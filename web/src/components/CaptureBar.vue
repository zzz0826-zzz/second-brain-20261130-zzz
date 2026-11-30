<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '../api';
import { syncClient } from '../services/sync-client';
import { localToday, parse } from '../services/parser';
import VoiceButton from './VoiceButton.vue';
import ConfirmCard from './ConfirmCard.vue';

const emit = defineEmits<{ (e: 'toast', text: string): void }>();
const text = ref('');
const busy = ref(false);
const pendingVoice = ref('');
const voiceToken = ref(0);
const preview = computed(() => (text.value.trim() ? parse(text.value) : null));
const voicePreview = computed(() => (pendingVoice.value.trim() ? parse(pendingVoice.value) : null));

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 语音识别结果只进草稿，不写库；用户点「存」才走提交。 */
function onVoiceResult(value: string) {
  pendingVoice.value = value;
  text.value = value;
}
function onInterim(value: string) {
  if (!pendingVoice.value) text.value = value;
}

async function submit() {
  const value = text.value.trim();
  if (!value || busy.value) return;
  busy.value = true;
  const parsed = parse(value);
  text.value = '';
  pendingVoice.value = '';
  try {
    if (navigator.onLine) {
      await api('/capture', {
        method: 'POST',
        body: JSON.stringify({ text: value, clientOpId: uid(), localDate: localToday() }),
      });
      await syncClient.pull();
      emit('toast', `已记入${parsed.kind === 'task' ? '任务' : '记忆'}`);
    } else {
      if (parsed.kind === 'task') {
        await syncClient.createTask(parsed.title, { dueDate: parsed.dueDate, priority: parsed.priority });
      } else {
        await syncClient.createNote(parsed.title, parsed.title, parsed.category, parsed.dueDate);
      }
      emit('toast', `离线已记下，联网后补写 · ${parsed.kind === 'task' ? '任务' : '记忆'}`);
    }
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '记录失败，已保留草稿');
  } finally {
    busy.value = false;
  }
}

function cancelVoice() {
  pendingVoice.value = '';
  text.value = '';
}
function retryVoice() {
  pendingVoice.value = '';
  text.value = '';
  voiceToken.value++;
}
</script>

<template>
  <section class="card capture">
    <div class="row">
      <input
        v-model="text"
        placeholder="记一下：# 任务 · @ 时间 · ! 重要 · #标签，回车即存"
        maxlength="1000"
        :disabled="busy"
        @keydown.enter="submit"
      />
      <VoiceButton
        :key="voiceToken"
        @result="onVoiceResult"
        @interim="onInterim"
        @toast="emit('toast', $event)"
      />
      <button :disabled="busy || !text.trim()" @click="submit">记一下</button>
    </div>
    <p v-if="preview && !pendingVoice" class="hint">
      将写入 <strong>{{ preview.kind === 'task' ? '任务' : '记忆' }}</strong>
      · {{ preview.title }}
      <template v-if="preview.dueDate"> · 日期 {{ preview.dueDate }}</template>
      <template v-if="preview.priority === 'high'"> · 高优先级</template>
      <template v-if="preview.tags.length"> · 标签 {{ preview.tags.join('、') }}</template>
      <template v-if="preview.kind === 'note'"> · 分类 {{ preview.category }}</template>
    </p>
    <ConfirmCard
      v-if="pendingVoice"
      :text="pendingVoice"
      :preview="voicePreview"
      @confirm="submit"
      @cancel="cancelVoice"
      @retry="retryVoice"
    />
  </section>
</template>

<style scoped>
.capture { margin-bottom: 18px; }
.capture .row input { flex: 1; min-width: 220px; }
.hint { margin: 10px 2px 0; color: var(--muted); font-size: 13px; }
</style>
