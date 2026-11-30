import { computed, ref, watch, type Ref } from 'vue';

/**
 * 长列表分片渲染：只把前 pageSize 项交给 Vue 渲染，点「加载更多」再扩大窗口。
 * 1000 条数据首屏只挂载 50 个节点，避免一次性 diff 造成滚动卡顿。
 */
export function useChunked<T>(source: () => T[], pageSize = 50) {
  const limit = ref(pageSize);
  const visible = computed(() => source().slice(0, limit.value));
  const total = computed(() => source().length);
  const remaining = computed(() => Math.max(0, total.value - limit.value));
  const hasMore = computed(() => remaining.value > 0);
  const more = () => { limit.value += pageSize; };
  const reset = () => { limit.value = pageSize; };
  // 数据源变短（删除/筛选）后回到首片，避免空白窗口
  watch(total, (n) => { if (n < limit.value) reset(); });
  return { visible, total, remaining, hasMore, more, reset, limit: limit as Ref<number> };
}
