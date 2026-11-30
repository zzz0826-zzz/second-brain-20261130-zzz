<script setup lang="ts">
import type { Conflict } from '../services/sync-client';

defineProps<{ conflict: Conflict }>();
const emit = defineEmits<{ (e: 'resolve', choice: 'server' | 'client'): void }>();
</script>

<template>
  <section class="card conflict" data-testid="conflict-card">
    <h2>检测到冲突</h2>
    <p><small>两端都修改了字段：{{ conflict.fields.join('、') }}。选择要保留的版本，不会静默丢弃任何一端。</small></p>
    <div class="cols">
      <div>
        <b>服务端版本</b>
        <small class="summary" data-testid="conflict-server-summary">{{ conflict.serverSummary || '来自另一台设备' }}</small>
        <pre>{{ JSON.stringify(conflict.server, null, 2) }}</pre>
      </div>
      <div>
        <b>我的版本</b>
        <small class="summary" data-testid="conflict-client-summary">{{ conflict.clientSummary || '本机' }}</small>
        <pre>{{ JSON.stringify(conflict.client, null, 2) }}</pre>
      </div>
    </div>
    <p v-if="conflict.device || conflict.at" class="origin">
      <small>来源：{{ conflict.device || '另一台设备' }} · {{ conflict.at ? new Date(conflict.at).toLocaleString() : '时间未知' }}</small>
    </p>
    <div class="row">
      <button @click="emit('resolve', 'server')">用服务端版本</button>
      <button class="secondary" @click="emit('resolve', 'client')">用我的版本</button>
    </div>
  </section>
</template>

<style scoped>
.conflict { border-left: 3px solid var(--warn); }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0; }
.cols > div { min-width: 0; }
.summary { display: block; color: var(--primary); margin: 4px 0 6px; word-break: break-word; }
.origin { color: var(--muted); margin: 8px 0; }
pre {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  background: var(--bg);
  border-radius: var(--radius-2);
  padding: 10px;
  max-height: 180px;
  overflow: auto;
}
@media (max-width: 768px) { .cols { grid-template-columns: 1fr; } }
</style>
