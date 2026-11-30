<script setup lang="ts">
import type { Parsed } from '../services/parser';

defineProps<{ text: string; preview: Parsed | null }>();
const emit = defineEmits<{
  (e: 'confirm'): void;
  (e: 'cancel'): void;
  (e: 'retry'): void;
}>();
</script>

<template>
  <div class="confirm" role="dialog" aria-label="确认语音内容" data-testid="voice-confirm">
    <div class="head">
      <span class="badge">语音识别结果</span>
      <button class="link-close" aria-label="放弃" @click="emit('cancel')">✕</button>
    </div>
    <p class="text">{{ text }}</p>
    <p v-if="preview" class="hint">
      将写入 <strong>{{ preview.kind === 'task' ? '任务' : '记忆' }}</strong>
      · {{ preview.title }}
      <template v-if="preview.dueDate"> · 日期 {{ preview.dueDate }}</template>
      <template v-if="preview.priority === 'high'"> · 高优先级</template>
    </p>
    <div class="row">
      <button data-testid="voice-confirm-save" @click="emit('confirm')">存</button>
      <button class="secondary" data-testid="voice-retry" @click="emit('retry')">重新识别</button>
      <button class="secondary" @click="emit('cancel')">取消</button>
    </div>
    <p class="tip"><small>确认前不会写入，可直接修改上方文字。</small></p>
  </div>
</template>

<style scoped>
.confirm { margin-top: 12px; border: 1px dashed var(--accent); border-radius: var(--radius); padding: 14px; background: var(--surface); }
.head { display: flex; align-items: center; justify-content: space-between; }
.text { margin: 10px 0; font-size: 16px; word-break: break-word; }
.hint { margin: 0 0 12px; color: var(--muted); font-size: 13px; }
.tip { margin: 10px 0 0; color: var(--muted); }
.link-close { background: transparent; border: 0; color: var(--muted); cursor: pointer; }
</style>
