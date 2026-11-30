<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import CaptureBar from '../components/CaptureBar.vue';
import TagPicker from '../components/TagPicker.vue';
import StatePanel from '../components/StatePanel.vue';
import { useChunked } from '../composables/useChunked';
import { api } from '../api';
import { renderMarkdown } from '../services/markdown';
import { syncClient, type Note } from '../services/sync-client';

const emit = defineEmits<{ (e: 'toast', text: string): void }>();
const version = ref(0);
const unsubscribe = syncClient.subscribe(() => { version.value++; });
const notes = computed(() => { version.value; return [...syncClient.notes]; });
const category = ref('全部');
const keyword = ref('');
const editing = ref<string | null>(null);
const draftTitle = ref('');
const draftContent = ref('');
const draftTags = ref<string[]>([]);
const expanded = ref<Record<string, boolean>>({});

const TEMPLATES: Record<string, string> = {
  会议记录: '# 会议记录\n\n- 时间：\n- 参与人：\n- 结论：\n- 待办：',
  日记: '# 日记\n\n- 今天做了：\n- 感受：\n- 明天：',
  周复盘: '# 周复盘\n\n- 完成：\n- 未完成：\n- 收获：\n- 下周：',
  读书笔记: '# 读书笔记\n\n- 书名：\n- 核心观点：\n- 我的想法：',
  决策记录: '# 决策记录\n\n- 背景：\n- 选项：\n- 决定：\n- 原因：',
};

const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return notes.value.filter((n) => {
    if (category.value !== '全部' && n.category !== category.value) return false;
    if (!q) return true;
    const haystack = `${n.title} ${n.content} ${(n.tags ?? []).join(' ')}`.toLowerCase();
    return haystack.includes(q);
  });
});

// 必须在 filtered 定义之后再创建：useChunked 的 watch 会立即求值数据源
const chunk = useChunked(() => filtered.value, 30);

onMounted(() => { void syncClient.pull(); });

function startEdit(note: Note) {
  editing.value = note.id;
  draftTitle.value = note.title;
  draftContent.value = note.content;
  draftTags.value = [...(note.tags ?? [])];
}
async function saveEdit(note: Note) {
  if (!draftTitle.value.trim()) return;
  await syncClient.updateNote(note.id, { title: draftTitle.value.trim(), content: draftContent.value });
  editing.value = null;
  if (draftTags.value.length) {
    try {
      for (const name of draftTags.value) {
        await api('/tags', {
          method: 'POST',
          body: JSON.stringify({ clientOpId: `${Date.now()}-tag-${name}`, name }),
        }).catch(() => undefined);
      }
    } catch { /* 标签失败不影响正文 */ }
  }
  emit('toast', '记忆已保存');
}
function remove(note: Note) {
  void syncClient.deleteNote(note.id);
  emit('toast', '已删除记忆');
}
function useTemplate(name: string) {
  draftContent.value = TEMPLATES[name] ?? '';
  if (!draftTitle.value) draftTitle.value = name;
}
function insertTemplateAsNote(name: string) {
  void syncClient.createNote(name, TEMPLATES[name] ?? '', '备忘');
  emit('toast', `已用「${name}」模板新建记忆`);
}
function excerpt(content: string) {
  return content.replace(/[#*`\[\]]/g, '').slice(0, 120);
}
</script>

<template>
  <CaptureBar @toast="emit('toast', $event)" />

  <section class="card">
    <div class="row">
      <h2 style="margin: 0">记忆</h2>
      <input v-model="keyword" class="search" placeholder="搜索标题、内容、标签" />
    </div>
    <div class="row filters">
      <button
        v-for="c in ['全部', '想法', '备忘', '偏好', '其他']"
        :key="c"
        class="secondary"
        :class="{ active: category === c }"
        @click="category = c"
      >{{ c }}</button>
    </div>
    <div class="row templates">
      <small>模板：</small>
      <button v-for="name in Object.keys(TEMPLATES)" :key="name" class="secondary" @click="insertTemplateAsNote(name)">{{ name }}</button>
    </div>

    <StatePanel
      v-if="syncClient.status === 'syncing' && !filtered.length"
      kind="skeleton"
      :rows="3"
    />
    <StatePanel
      v-else-if="syncClient.status === 'offline' && !filtered.length"
      kind="offline"
    />
    <StatePanel v-else-if="!filtered.length" kind="empty" />

    <div class="grid">
      <article v-for="note in chunk.visible.value" :key="note.id" class="note" :class="`c-${note.category}`">
        <template v-if="editing === note.id">
          <input v-model="draftTitle" maxlength="300" />
          <textarea v-model="draftContent" rows="8"></textarea>
          <TagPicker v-model="draftTags" />
          <div class="row">
            <button v-for="name in Object.keys(TEMPLATES)" :key="name" class="secondary" @click="useTemplate(name)">{{ name }}</button>
          </div>
          <div class="row">
            <button @click="saveEdit(note)">保存</button>
            <button class="secondary" @click="editing = null">取消</button>
          </div>
        </template>
        <template v-else>
          <header>
            <span class="cat">{{ note.category }}</span>
            <small>{{ (note.noteDate || note.updatedAt).slice(0, 10) }}</small>
          </header>
          <h3>{{ note.title }}</h3>
          <div class="content" :class="{ clamp: !expanded[note.id] }" v-html="renderMarkdown(note.content)"></div>
          <button v-if="note.content.length > 120" class="secondary" @click="expanded[note.id] = !expanded[note.id]">
            {{ expanded[note.id] ? '收起' : '展开' }}
          </button>
          <p v-if="note.tags?.length" class="tags">{{ note.tags.map((t) => '#' + t).join(' ') }}</p>
          <p v-if="note.links?.length" class="tags">关联 {{ note.links.length }} 条记忆</p>
          <footer>
            <button class="secondary" @click="startEdit(note)">编辑</button>
            <button class="danger" @click="remove(note)">删除</button>
          </footer>
        </template>
      </article>
    </div>
    <button v-if="chunk.hasMore.value" class="secondary load-more" @click="chunk.more()">
      加载更多（剩余 {{ chunk.remaining.value }} 条）
    </button>
  </section>
</template>

<style scoped>
.search { width: 240px; }
.filters, .templates { margin-top: 12px; gap: 6px; flex-wrap: wrap; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 16px; }
.note { padding: 14px 16px; background: var(--surface-float); border: 1px solid var(--border); border-left: 3px solid var(--border); border-radius: var(--radius-2); min-width: 0; box-shadow: var(--shadow-1); }
.note.c-想法 { border-left-color: var(--tag-idea); }
.note.c-备忘 { border-left-color: var(--tag-read); }
.note.c-偏好 { border-left-color: var(--tag-life); }
.note.c-其他 { border-left-color: var(--tag-work); }
.note header { display: flex; justify-content: space-between; align-items: center; }
.note .cat { font-size: 11px; color: var(--primary); background: var(--primary-soft); border-radius: var(--radius-1); padding: 1px 7px; }
.note h3 { font-family: var(--serif); font-size: 16px; margin: 10px 0 8px; }
.note .content { font-size: 13px; color: var(--muted); line-height: 1.8; }
.note .content :deep(h3) { font-family: var(--serif); font-size: 14px; color: var(--text); margin: 10px 0 4px; }
.note .content.clamp { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.note .content :deep(p) { margin: 0 0 6px; }
.note .content :deep(.wikilink) { color: var(--primary); background: var(--primary-soft); border-radius: var(--radius-1); padding: 0 3px; }
.note footer { margin-top: 12px; display: flex; gap: 6px; }
.note textarea { width: 100%; margin: 8px 0; }
.tags { font-size: 12px; color: var(--primary); margin: 8px 0 0; }
button.active { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
.hint { color: var(--muted); font-size: 13px; }
@media (max-width: 768px) { .grid { grid-template-columns: 1fr; } .search { width: 100%; margin-top: 10px; } }
</style>
