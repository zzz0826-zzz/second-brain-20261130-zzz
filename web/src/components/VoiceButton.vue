<script setup lang="ts">
import { onUnmounted, ref } from 'vue';
import { startListening, voiceSupported, type VoiceSession } from '../services/voice';

const emit = defineEmits<{
  (e: 'result', text: string): void;
  (e: 'interim', text: string): void;
  (e: 'toast', text: string): void;
}>();

// 只在支持 Web Speech 且非 insecure context 时渲染；不支持时父级降级为纯文字录入。
const supported = ref(voiceSupported());
const listening = ref(false);
let session: VoiceSession | null = null;

function stop() {
  session?.stop();
  session = null;
  listening.value = false;
}

function start() {
  if (listening.value) { stop(); return; }
  let finalText = '';
  session = startListening({
    onInterim: (text) => emit('interim', text),
    onFinal: (text) => {
      finalText = text;
      emit('result', text);
      stop();
    },
    onError: (message) => { if (message) emit('toast', message); },
    onEnd: () => {
      listening.value = false;
      session = null;
      if (finalText) emit('result', finalText);
    },
  });
  if (session) listening.value = true;
}

onUnmounted(() => session?.abort());
</script>

<template>
  <button
    v-if="supported"
    type="button"
    class="voice-btn"
    :class="{ listening }"
    :aria-label="listening ? '停止录音' : '语音输入'"
    :data-testid="listening ? 'voice-stop' : 'voice-start'"
    @click="start"
  >
    <span class="mic" aria-hidden="true">🎤</span>
    <span class="wave" aria-hidden="true" v-if="listening"><i></i><i></i><i></i></span>
    <span class="label">{{ listening ? '聆听中…' : '语音输入' }}</span>
  </button>
</template>

<style scoped>
.voice-btn { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.voice-btn.listening { border-color: var(--danger); color: var(--danger); }
.wave { display: inline-flex; align-items: center; gap: 2px; height: 14px; }
.wave i { width: 2px; height: 6px; background: currentColor; border-radius: 2px; animation: pulse .9s ease-in-out infinite; }
.wave i:nth-child(2) { animation-delay: .15s; }
.wave i:nth-child(3) { animation-delay: .3s; }
@keyframes pulse { 0%, 100% { height: 4px; } 50% { height: 14px; } }
@media (prefers-reduced-motion: reduce) { .wave i { animation: none; height: 8px; } }
</style>
