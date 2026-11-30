<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{ open: boolean; workspaceName?: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();
const step = ref(0);
const steps = [
  { title: `欢迎来到${props.workspaceName || '工作台'}`, body: '这里把任务、记忆和习惯放在同一个账号里，所有数据都能跨设备同步。' },
  { title: '一句话捕获', body: '在输入框直接写：#标签、@日期、!优先级会自动识别；「记个想法：…」会存成记忆。' },
  { title: '今日与复盘', body: '「今日」页聚合待办、习惯打卡与提醒；「复盘」页用 7/30 天视图看完成节奏。' },
  { title: '随时找到它', body: 'Ctrl/⌘ + K 打开命令面板；数据主权在首页，可一键导出或导入 JSON。' },
];

function finish() {
  try { localStorage.setItem('wb_onboarded_v1', '1'); } catch { /* 隐私模式下忽略 */ }
  emit('close');
}
function next() {
  if (step.value >= steps.length - 1) return finish();
  step.value++;
}
</script>

<template>
  <aside v-if="open" class="guide" role="dialog" aria-label="新手引导">
    <span class="badge">{{ step + 1 }} / {{ steps.length }}</span>
    <h2>{{ steps[step].title }}</h2>
    <p>{{ steps[step].body }}</p>
    <div class="row">
      <button class="secondary" v-if="step > 0" @click="step--">上一步</button>
      <span class="spacer"></span>
      <button class="secondary" @click="finish">跳过</button>
      <button @click="next">{{ step === steps.length - 1 ? '开始使用' : '下一步' }}</button>
    </div>
  </aside>
</template>

<style scoped>
.guide { position: fixed; right: 18px; bottom: 18px; z-index: 40; width: min(360px, calc(100vw - 36px)); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-3); padding: 18px; box-shadow: var(--shadow-3); pointer-events: none; }
h2 { font-family: var(--serif); font-size: 16px; margin: 10px 0 4px; }
p { font-size: 13px; color: var(--muted); }
.row { margin-top: 14px; pointer-events: auto; }
button { min-height: 36px; padding: 6px 12px; font-size: 13px; }
</style>
