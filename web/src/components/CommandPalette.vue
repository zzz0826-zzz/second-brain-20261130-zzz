<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { api } from '../api';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'navigate', payload: { kind: string; id: string }): void;
}>();

interface Result { kind: string; id: string; title: string; subtitle: string }
const q = ref('');
const results = ref<Result[]>([]);
const input = ref<HTMLInputElement | null>(null);
let seq = 0;

async function search() {
  const current = ++seq;
  try {
    const res = await api<{ items: Result[] }>(`/commands?q=${encodeURIComponent(q.value)}`);
    if (current === seq) results.value = res.items;
  } catch {
    if (current === seq) results.value = [];
  }
}

function choose(item: Result) {
  emit('navigate', { kind: item.kind, id: item.id });
  emit('close');
}

watch(() => props.open, async (open) => {
  if (!open) return;
  q.value = '';
  await search();
  await nextTick();
  input.value?.focus();
});
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <div class="panel" role="dialog" aria-label="命令面板">
      <input ref="input" v-model="q" placeholder="搜索任务、记忆、习惯或命令…" maxlength="100" @input="search" @keydown.esc="emit('close')" />
      <div class="results">
        <button v-for="r in results" :key="`${r.kind}-${r.id}`" class="result" @click="choose(r)">
          <span class="badge">{{ r.kind }}</span>
          <span><strong>{{ r.title }}</strong><small>{{ r.subtitle }}</small></span>
        </button>
        <p v-if="!results.length"><small>没有匹配结果。</small></p>
      </div>
      <p class="hint"><small>Esc 关闭 · Ctrl/⌘ + K 随时打开</small></p>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: var(--overlay); z-index: 80; display: flex; align-items: flex-start; justify-content: center; padding: 12vh 16px 16px; }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-3); box-shadow: var(--shadow-4); width: min(560px, 100%); padding: 14px; }
.results { max-height: 48vh; overflow-y: auto; margin-top: 10px; }
.result { display: flex; gap: 12px; align-items: center; width: 100%; text-align: left; background: transparent; color: var(--text); border-radius: var(--radius-2); padding: 10px 8px; }
.result:hover { background: var(--bg); }
.result strong { display: block; }
.result small { display: block; color: var(--muted); }
.hint { margin: 8px 2px 0; }
</style>
