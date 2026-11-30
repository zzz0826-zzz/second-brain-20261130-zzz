<script setup lang="ts">
type Kind = 'skeleton' | 'empty' | 'error' | 'offline' | 'forbidden';
const props = withDefaults(defineProps<{
  kind: Kind;
  title?: string;
  detail?: string;
  retry?: boolean;
  rows?: number;
}>(), { rows: 3 });
defineEmits<{ (e: 'retry'): void }>();

const ICONS: Record<Kind, string> = {
  skeleton: '…', empty: '空', error: '!', offline: '离', forbidden: '禁',
};
const TITLES: Record<Kind, string> = {
  skeleton: '正在加载', empty: '这里还没有内容', error: '加载失败', offline: '当前离线', forbidden: '没有权限',
};
const DETAILS: Record<Kind, string> = {
  skeleton: '',
  empty: '换个条件试试，或添加一条新记录。',
  error: '请求没有成功，可以稍后重试。',
  offline: '离线时写入会先存本地，联网后自动补写。',
  forbidden: '该内容不属于你或已被移除。',
};
</script>

<template>
  <div
    v-if="kind === 'skeleton'"
    class="state-panel state-skeleton"
    :data-testid="`state-${kind}`"
    role="status"
    aria-label="正在加载"
  >
    <div v-for="i in props.rows" :key="i" class="state-skeleton-line" :style="{ width: `${100 - i * 12}%` }"></div>
  </div>
  <div v-else class="state-panel" :class="`state-${kind}`" :data-testid="`state-${kind}`" role="status">
    <div class="state-icon" aria-hidden="true">{{ ICONS[kind] }}</div>
    <div class="state-title">{{ title ?? TITLES[kind] }}</div>
    <div class="state-detail">{{ detail ?? DETAILS[kind] }}</div>
    <button v-if="retry" class="secondary" @click="$emit('retry')">重试</button>
  </div>
</template>
