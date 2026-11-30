<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';
import {
  DEFAULT_LAYOUT, normalizeLayout, type LayoutConfig, type ModuleMeta,
} from '../services/layout';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'toast', text: string): void; (e: 'preview', cfg: LayoutConfig): void }>();

const meta = ref<ModuleMeta[]>([]);
const draft = ref<LayoutConfig>({ ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], hidden: [] });
const saving = ref(false);
const loaded = ref(false);
const dragId = ref('');
const overId = ref('');

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function applyPreview() {
  emit('preview', normalizeLayout(draft.value));
}

async function load() {
  try {
    const [m, l] = await Promise.all([
      api<{ items: ModuleMeta[] }>('/layout/modules'),
      api<{ layout: LayoutConfig }>('/layout'),
    ]);
    meta.value = m.items;
    draft.value = normalizeLayout(l.layout);
    applyPreview();
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '布局加载失败');
  } finally {
    loaded.value = true;
  }
}

function toggle(id: string) {
  const hidden = [...draft.value.hidden];
  const idx = hidden.indexOf(id);
  if (idx >= 0) hidden.splice(idx, 1);
  else if (hidden.length < draft.value.order.length - 1) hidden.push(id);
  else { emit('toast', '至少保留一个可见模块'); return; }
  draft.value = { ...draft.value, hidden };
  applyPreview();
}

function move(from: number, to: number) {
  if (from < 0 || to < 0 || from >= draft.value.order.length || to >= draft.value.order.length) return;
  const order = [...draft.value.order];
  const [item] = order.splice(from, 1);
  if (!item) return;
  order.splice(to, 0, item);
  draft.value = { ...draft.value, order };
  applyPreview();
}

function drop(target: string) {
  const from = draft.value.order.indexOf(dragId.value);
  const to = draft.value.order.indexOf(target);
  if (from >= 0 && to >= 0 && from !== to) move(from, to);
  dragId.value = '';
  overId.value = '';
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  const cfg = normalizeLayout(draft.value);
  try {
    const res = await api<{ layout: LayoutConfig }>('/layout', {
      method: 'PUT',
      body: JSON.stringify({ clientOpId: uid(), layout: cfg }),
    });
    draft.value = normalizeLayout(res.layout);
    applyPreview();
    emit('toast', '布局已保存并同步到其他设备');
    emit('close');
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '布局保存失败');
  } finally {
    saving.value = false;
  }
}

function reset() {
  draft.value = { ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], hidden: [] };
  applyPreview();
  emit('toast', '已恢复默认布局，记得保存');
}

function labelOf(id: string) {
  return meta.value.find((m) => m.id === id)?.label ?? id;
}
function emojiOf(id: string) {
  return meta.value.find((m) => m.id === id)?.emoji ?? '•';
}

onMounted(() => { if (props.open) void load(); });
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <div class="panel" role="dialog" aria-label="布局编辑器" data-testid="layout-panel" :data-loaded="loaded">
      <div class="head">
        <div>
          <h2>布局编辑器</h2>
          <p><small>拖拽排序或隐藏模块，改动即时预览；保存后同步到其他设备。</small></p>
        </div>
        <button class="secondary" aria-label="关闭布局编辑器" @click="emit('close')">✕ 关闭</button>
      </div>

      <ul class="modules">
        <li
          v-for="(id, index) in draft.order"
          :key="id"
          class="module"
          :class="{ hidden: draft.hidden.includes(id), dragover: overId === id }"
          draggable="true"
          :data-testid="`layout-row-${id}`"
          @dragstart="dragId = id"
          @dragover.prevent="overId = id"
          @dragleave="overId = ''"
          @drop.prevent="drop(id)"
          @dragend="dragId = ''; overId = ''"
        >
          <span class="grip" aria-hidden="true">⠿</span>
          <span class="name">{{ emojiOf(id) }} {{ labelOf(id) }}</span>
          <span class="row">
            <button class="secondary" :disabled="index === 0" :aria-label="`上移${labelOf(id)}`" @click="move(index, index - 1)">↑</button>
            <button class="secondary" :disabled="index === draft.order.length - 1" :aria-label="`下移${labelOf(id)}`" @click="move(index, index + 1)">↓</button>
            <label class="toggle">
              <input
                type="checkbox"
                :checked="!draft.hidden.includes(id)"
                :aria-label="`显示${labelOf(id)}`"
                @change="toggle(id)"
              /> 显示
            </label>
          </span>
        </li>
      </ul>

      <div class="row actions">
        <button :disabled="saving" data-testid="layout-save" @click="save">{{ saving ? '保存中…' : '保存布局' }}</button>
        <button class="secondary" @click="reset">恢复默认</button>
        <span class="spacer"></span>
        <button class="secondary" @click="emit('close')">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: var(--overlay); z-index: 86; display: flex; align-items: flex-start; justify-content: center; padding: 20px 12px; overflow-y: auto; }
.panel { width: min(640px, 100%); background: var(--surface); border-radius: var(--radius); padding: 20px; box-shadow: var(--shadow); }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.head h2 { margin: 0 0 6px; }
.head p { margin: 0 0 14px; color: var(--muted); }
.modules { list-style: none; padding: 0; margin: 0 0 16px; display: grid; gap: 8px; }
.module { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); }
.module.hidden { opacity: .55; }
.module.dragover { border-color: var(--primary); }
.grip { cursor: grab; color: var(--muted); }
.name { flex: 1; min-width: 0; }
.toggle { font-size: 13px; color: var(--muted); white-space: nowrap; }
.actions { margin-top: 6px; }
@media (max-width: 480px) {
  .module { flex-wrap: wrap; }
  .name { flex-basis: 100%; }
}
</style>
