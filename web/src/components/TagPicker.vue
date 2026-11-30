<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';

const props = defineProps<{ modelValue: string[] }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: string[]): void }>();
const available = ref<string[]>([]);
const draft = ref('');

onMounted(async () => {
  try {
    const res = await api<{ items: Array<{ name: string }> }>('/tags?limit=200');
    available.value = res.items.map((t) => t.name);
  } catch {
    // 标签接口不可用不影响记录本身
  }
});

function toggle(name: string) {
  const current = props.modelValue;
  emit('update:modelValue', current.includes(name) ? current.filter((t) => t !== name) : [...current, name]);
}

function addDraft() {
  const names = draft.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
  draft.value = '';
  if (!names.length) return;
  const merged = [...props.modelValue];
  for (const name of names) {
    if (!merged.includes(name)) merged.push(name);
    if (!available.value.includes(name)) available.value.push(name);
  }
  emit('update:modelValue', merged);
}
</script>

<template>
  <div class="tags">
    <button
      v-for="name in available"
      :key="name"
      type="button"
      class="tag"
      :class="{ active: modelValue.includes(name) }"
      @click="toggle(name)"
    >#{{ name }}</button>
    <input v-model="draft" class="tag-input" placeholder="新标签，回车添加" @keydown.enter.prevent="addDraft" />
  </div>
</template>

<style scoped>
.tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tag { padding: 5px 10px; font-size: 12px; min-height: 32px; border-radius: 999px; background: var(--surface); color: var(--muted); border: 1px solid var(--border); }
.tag.active { color: var(--primary); border-color: var(--primary); }
.tag-input { width: 150px; min-height: 32px; font-size: 12px; padding: 5px 9px; }
</style>
