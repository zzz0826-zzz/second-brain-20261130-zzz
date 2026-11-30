<script setup lang="ts">
import { ref } from 'vue';
import type { QueueOp } from '../services/sync-client';

const props = defineProps<{
  status: string;
  lastSync: string | null;
  pending: number;
  pauseReason?: string;
  notice?: string;
  queueItems?: ReadonlyArray<QueueOp>;
}>();
const emit = defineEmits<{
  (e: 'sync'): void;
  (e: 'retry', opId: string): void;
  (e: 'remove', opId: string): void;
}>();

const expanded = ref(false);

function format(value: string | null): string {
  if (!value) return '尚未同步';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '时间未知' : d.toLocaleTimeString();
}
function label(): string {
  if (props.status === 'offline') return '离线 · 写入先存本地';
  if (props.status === 'reconnecting') return '实时同步已暂停 · 正在重试';
  if (props.status === 'syncing') return '同步中';
  return '在线 · 已连接服务端';
}
function opLabel(op: QueueOp): string {
  const body = op.body && typeof op.body === 'object' ? op.body as Record<string, unknown> : {};
  const title = String(body.title ?? body.name ?? '').slice(0, 24);
  const action = op.method === 'POST' ? '新增' : op.method === 'DELETE' ? '删除' : '修改';
  return `${action} ${op.path.split('?')[0]}${title ? ' · ' + title : ''}`;
}
</script>

<template>
  <div class="syncbar" data-testid="sync-badge">
    <span class="dot" :class="status"></span>
    <strong :class="{ warn: status === 'reconnecting' || status === 'offline' }">{{ label() }}</strong>
    <small>最近同步 {{ format(lastSync) }}</small>
    <small v-if="pending" data-testid="pending-count">· {{ pending }} 条待同步</small>
    <button v-if="pending" class="link" data-testid="queue-toggle" @click="expanded = !expanded">
      {{ expanded ? '收起明细' : '查看明细' }}
    </button>
    <button class="secondary" @click="emit('sync')">手动同步</button>
  </div>

  <div v-if="expanded && pending" class="queue" data-testid="queue-detail">
    <p class="hint"><small>断网期间的改动按序保留，可单独重试或丢弃。丢弃会失去该条本地改动。</small></p>
    <ul>
      <li v-for="op in queueItems || []" :key="op.opId" :data-testid="`queue-item-${op.opId}`">
        <span class="qmeta">
          <b>{{ opLabel(op) }}</b>
          <small>{{ new Date(op.createdAt).toLocaleTimeString() }}{{ op.retries ? ` · 已重试 ${op.retries} 次` : '' }}</small>
          <small v-if="op.lastError" class="error">{{ op.lastError }}</small>
        </span>
        <span class="row">
          <button class="secondary" @click="emit('retry', op.opId)">重试</button>
          <button class="danger" @click="emit('remove', op.opId)">丢弃</button>
        </span>
      </li>
      <li v-if="!queueItems?.length"><small>队列已清空。</small></li>
    </ul>
  </div>
</template>

<style scoped>
.syncbar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  background: var(--surface); border-radius: var(--radius); padding: 10px 14px;
  box-shadow: var(--shadow); margin-bottom: 16px;
}
.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ok); flex: none; }
.dot.offline, .dot.reconnecting { background: var(--warn); }
.dot.syncing { background: var(--primary); animation: pulse 1s ease-in-out infinite; }
strong.warn { color: var(--warn); }
button.secondary { margin-left: auto; min-height: 36px; padding: 6px 12px; }
button.link { min-height: 0; background: transparent; color: var(--primary); border: 0; padding: 2px 4px; font-size: 12px; }
.queue { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; margin-bottom: 16px; }
.queue .hint { color: var(--muted); margin: 0 0 8px; }
.queue ul { list-style: none; padding: 0; margin: 0; }
.queue li { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--border); }
.qmeta { min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
.qmeta b { font-size: 12px; }
.qmeta small { font-size: 11px; color: var(--muted); }
.qmeta small.error { color: var(--danger); }
.queue li .row { margin-left: auto; gap: 6px; }
@keyframes pulse { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .dot.syncing { animation: none; } }
</style>
