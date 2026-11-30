<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api';
import { exportFileName, type WorkspaceConfig } from '../services/workspace';

const props = defineProps<{ workspace?: WorkspaceConfig }>();
const emit = defineEmits<{ (e: 'toast', text: string): void }>();
const file = ref<HTMLInputElement | null>(null);
const busy = ref(false);

async function exportData() {
  busy.value = true;
  try {
    const data = await api<Record<string, unknown>>('/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportFileName(props.workspace);
    a.click();
    URL.revokeObjectURL(url);
    emit('toast', '已导出全部数据');
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '导出失败');
  } finally {
    busy.value = false;
  }
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const selected = input.files?.[0];
  if (!selected) return;
  busy.value = true;
  try {
    const payload = JSON.parse(await selected.text()) as unknown;
    const res = await api<{ imported: number; skipped: number }>('/import', {
      method: 'POST', body: JSON.stringify(payload),
    });
    emit('toast', `导入完成：${res.imported} 条，跳过 ${res.skipped} 条`);
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '导入失败');
  } finally {
    busy.value = false;
    input.value = '';
  }
}
</script>

<template>
  <section class="card">
    <h2>备份与迁移</h2>
    <p><small>一键导出自己的全部记录为 JSON；导入时按内容重建，重复导入不会产生副本。</small></p>
    <div class="row">
      <button class="secondary" :disabled="busy" @click="exportData">导出数据</button>
      <input ref="file" type="file" accept="application/json,.json" hidden @change="onFile" />
      <button class="secondary" :disabled="busy" @click="file?.click()">导入数据</button>
    </div>
  </section>
</template>
