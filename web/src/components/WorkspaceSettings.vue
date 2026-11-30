<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '../api';
import { DEFAULT_WORKSPACE, displayName, type WorkspaceConfig } from '../services/workspace';

const props = defineProps<{ open: boolean; current: WorkspaceConfig }>();
const emit = defineEmits<{
  (e: 'toast', text: string): void;
  (e: 'saved', value: WorkspaceConfig): void;
  (e: 'close'): void;
}>();

const name = ref(props.current.name || '');
const subtitle = ref(props.current.subtitle || '');
const emoji = ref(props.current.emoji || '');
const busy = ref(false);
const error = ref('');

watch(() => props.open, (open) => {
  if (!open) return;
  name.value = props.current.name || '';
  subtitle.value = props.current.subtitle || '';
  emoji.value = props.current.emoji || '';
  error.value = '';
});

const charCount = computed(() => Array.from(name.value.trim()).length);
const preview = computed<WorkspaceConfig>(() => ({
  name: name.value.trim() || DEFAULT_WORKSPACE.name,
  subtitle: subtitle.value.trim(),
  emoji: emoji.value.trim() || '拾',
}));
const previewName = computed(() => displayName(preview.value, 20));

function validate(): string {
  const trimmed = name.value.trim();
  if (!trimmed) return '名称不能为空';
  if (/[\u0000-\u001f\u007f]/.test(name.value)) return '名称不能包含控制字符或换行';
  if (/[<>]/i.test(trimmed)) return '名称不能包含尖括号';
  if (Array.from(trimmed).length > 20) return '名称不能超过 20 个字符';
  if (subtitle.value.length > 60) return '一句话说明不能超过 60 个字符';
  if (/[\u0000-\u001f\u007f]/.test(subtitle.value)) return '说明不能包含控制字符或换行';
  if (/[\u0000-\u001f\u007f<>]/.test(emoji.value)) return '图标包含非法字符';
  return '';
}

async function save() {
  error.value = validate();
  if (error.value) return;
  busy.value = true;
  try {
    const res = await api<{ workspace: WorkspaceConfig }>('/workspace', {
      method: 'PUT',
      body: JSON.stringify({
        clientOpId: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        workspace: preview.value,
      }),
    });
    emit('saved', res.workspace);
    emit('toast', '工作台名称已保存，其他设备会自动同步');
    emit('close');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    busy.value = false;
  }
}

async function reset() {
  busy.value = true;
  try {
    const res = await api<{ workspace: WorkspaceConfig }>('/workspace/reset', {
      method: 'POST',
      body: JSON.stringify({ clientOpId: `ws-reset-${Date.now()}` }),
    });
    name.value = res.workspace.name;
    subtitle.value = '';
    emoji.value = '';
    emit('saved', res.workspace);
    emit('toast', '已恢复默认名称');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '恢复失败';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <div class="panel" role="dialog" aria-label="工作台名称设置" data-testid="workspace-panel">
      <button class="link-close" aria-label="关闭" @click="emit('close')">✕</button>
      <h2>工作台名称</h2>
      <p class="hint"><small>改一处，全站标题、侧边栏、导出文件名都会跟着变；其他设备无需刷新自动同步。</small></p>

      <label for="ws-name">名称（必填，≤20 字符）</label>
      <input
        id="ws-name"
        v-model="name"
        data-testid="workspace-name-input"
        maxlength="40"
        placeholder="我的工作台"
        @input="error = ''"
      />
      <p class="counter" :class="{ over: charCount > 20 }" data-testid="workspace-char-count">{{ charCount }} / 20</p>

      <label for="ws-subtitle">一句话说明（可选，≤60 字符）</label>
      <input id="ws-subtitle" v-model="subtitle" maxlength="80" placeholder="记录与思考的地方" />

      <label for="ws-emoji">图标标识（可选，1 个字符）</label>
      <input id="ws-emoji" v-model="emoji" maxlength="8" placeholder="拾" />

      <div class="preview" data-testid="workspace-preview">
        <span class="prev-mark">{{ preview.emoji || '拾' }}</span>
        <span class="prev-meta">
          <b>{{ previewName }}</b>
          <small v-if="preview.subtitle">{{ preview.subtitle }}</small>
        </span>
      </div>

      <p v-if="error" class="error" data-testid="workspace-error">{{ error }}</p>

      <div class="row actions">
        <button class="secondary" :disabled="busy" @click="reset">恢复默认</button>
        <span class="spacer"></span>
        <button class="secondary" @click="emit('close')">取消</button>
        <button :disabled="busy" data-testid="workspace-save" @click="save">保存</button>
      </div>
      <p class="tip"><small>iOS 需删除旧图标后重新「添加到主屏幕」、Android 需移除旧图标重装，才会显示新名字。</small></p>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: var(--overlay); z-index: 86; display: flex; align-items: flex-start; justify-content: center; padding: 12vh 16px 16px; }
.panel { position: relative; width: min(480px, 100%); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-3); box-shadow: var(--shadow-4); padding: 20px; }
.link-close { position: absolute; right: 14px; top: 12px; background: transparent; color: var(--muted); border: 0; min-height: 0; padding: 2px 6px; }
h2 { font-family: var(--serif); margin: 0 0 6px; }
.hint { color: var(--muted); margin: 0 0 16px; }
label { display: block; font-size: 12px; color: var(--muted); margin: 12px 0 4px; }
input { width: 100%; }
.counter { text-align: right; font-size: 11px; color: var(--muted); margin: 4px 2px 0; }
.counter.over { color: var(--danger); }
.preview { display: flex; align-items: center; gap: 10px; margin: 18px 0; padding: 12px; border: 1px dashed var(--border); border-radius: var(--radius-2); background: var(--bg); }
.prev-mark { width: 32px; height: 32px; border-radius: var(--radius-2); background: var(--primary); color: #fff; display: grid; place-items: center; font-family: var(--serif); flex: none; }
.prev-meta { min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
.prev-meta b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prev-meta small { font-size: 11px; color: var(--muted); }
.actions { margin-top: 12px; }
.tip { margin-top: 12px; color: var(--muted); }
</style>
