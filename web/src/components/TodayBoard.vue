<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { api } from '../api';
import { syncClient, type Task, type Note } from '../services/sync-client';

const emit = defineEmits<{ (e: 'toast', text: string): void }>();

interface HabitStatus {
  id: string;
  name: string;
  rule: string | null;
  target: number | null;
  checked: boolean;
  streak: number;
}
interface TodayData {
  date: string;
  tasks: { due: Task[]; overdue: Task[]; completed: Task[]; upcoming: Task[] };
  notes: Note[];
  habits: HabitStatus[];
  pomodoros: { count: number; minutes: number };
  notifications: Array<{ id: string; type: string; payload: string | null; dueAt: string | null }>;
}

const data = ref<TodayData | null>(null);
const error = ref('');
const newHabit = ref('');
const version = ref(0);
let unsubscribe: (() => void) | null = null;
let timer: number | undefined;

function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function load() {
  try {
    data.value = await api<TodayData>(`/today?date=${localDay()}`);
    error.value = '';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '今日汇总加载失败';
  }
}

async function check(habit: HabitStatus) {
  try {
    await syncClient.toggleCheckin(habit.id, localDay(), !habit.checked);
    await load();
    emit('toast', habit.checked ? '已取消今日打卡' : `已打卡：${habit.name}`);
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '打卡失败');
  }
}

async function addHabit() {
  const name = newHabit.value.trim();
  if (!name) return;
  newHabit.value = '';
  await syncClient.createHabit(name);
  await load();
  emit('toast', `已创建习惯：${name}`);
}

async function removeHabit(habit: HabitStatus) {
  await syncClient.deleteHabit(habit.id);
  await load();
  emit('toast', '习惯已删除');
}

async function readNotification(id: string) {
  await syncClient.markNotificationRead(id);
  await load();
}

onMounted(() => {
  void load();
  unsubscribe = syncClient.subscribe(() => {
    version.value++;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void load(), 200);
  });
  timer = window.setInterval(() => void load(), 60_000);
});
onUnmounted(() => {
  unsubscribe?.();
  window.clearTimeout(timer);
});
</script>

<template>
  <section class="card today">
    <div class="row">
      <h2>今日概览</h2>
      <span class="badge">{{ data?.date || localDay() }}</span>
    </div>
    <div v-if="data" class="stats">
      <div class="stat"><strong>{{ data.tasks.due.length }}</strong><small>今日待办</small></div>
      <div class="stat"><strong>{{ data.tasks.overdue.length }}</strong><small>逾期</small></div>
      <div class="stat"><strong>{{ data.tasks.completed.length }}</strong><small>今日完成</small></div>
      <div class="stat"><strong>{{ data.notes.length }}</strong><small>今日记录</small></div>
      <div class="stat"><strong>{{ data.pomodoros.minutes }}</strong><small>专注分钟</small></div>
    </div>
    <p v-if="error" class="error">{{ error }}</p>

    <div v-if="data" class="columns">
      <div>
        <h3>待办与逾期</h3>
        <div v-for="t in [...data.tasks.overdue, ...data.tasks.due]" :key="t.id" class="today-task">
          <span :class="{ overdue: t.dueDate && t.dueDate < data.date }">{{ t.title }}</span>
          <small>{{ t.dueDate || '无日期' }}</small>
        </div>
        <p v-if="!data.tasks.overdue.length && !data.tasks.due.length"><small>今天没有待办，清爽。</small></p>
      </div>
      <div>
        <h3>接下来</h3>
        <div v-for="t in data.tasks.upcoming" :key="t.id" class="today-task">
          <span>{{ t.title }}</span><small>{{ t.dueDate }}</small>
        </div>
        <p v-if="!data.tasks.upcoming.length"><small>暂无后续安排。</small></p>
      </div>
    </div>
  </section>

  <section class="card">
    <div class="row"><h2>习惯打卡</h2><span class="badge">{{ data?.habits.length || 0 }} 个习惯</span></div>
    <div class="row">
      <input v-model="newHabit" placeholder="新增习惯，例如：每天读书 20 分钟" maxlength="80" @keydown.enter="addHabit" />
      <button @click="addHabit">添加</button>
    </div>
    <div v-for="h in data?.habits || []" :key="h.id" class="habit-row">
      <div>
        <strong>{{ h.name }}</strong>
        <small>连续 {{ h.streak }} 天 · {{ h.rule || '每日' }}</small>
      </div>
      <div class="row">
        <button :class="{ secondary: !h.checked }" @click="check(h)">{{ h.checked ? '已打卡 ✓' : '打卡' }}</button>
        <button class="secondary" @click="removeHabit(h)">删除</button>
      </div>
    </div>
    <p v-if="!data?.habits.length"><small>还没有习惯，添加一个开始连续记录。</small></p>
  </section>

  <section v-if="data?.notifications.length" class="card">
    <h2>提醒</h2>
    <div v-for="n in data.notifications" :key="n.id" class="notice-row">
      <span>{{ n.type }} · {{ n.payload }}</span>
      <button class="secondary" @click="readNotification(n.id)">标记已读</button>
    </div>
  </section>
</template>

<style scoped>
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 10px; margin: var(--d-3) 0; }
.stat { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-3); padding: 14px; text-align: center; }
.stat strong { display: block; font-family: var(--serif); font-size: 26px; color: var(--primary); font-variant-numeric: tabular-nums; }
.stat small { display: block; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 18px; }
h3 { font-family: var(--serif); font-size: 16px; margin: 12px 0 6px; color: var(--text); }
.today-task, .habit-row, .notice-row { display: flex; justify-content: space-between; gap: 12px; align-items: center; padding: 11px 0; border-bottom: 1px solid var(--border); }
.today-task:last-child, .habit-row:last-child, .notice-row:last-child { border-bottom: 0; }
.today-task small, .habit-row small { display: block; }
.overdue { color: var(--danger); }
</style>
