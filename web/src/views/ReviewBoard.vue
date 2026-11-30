<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api';

interface DayStat {
  date: string;
  tasksDone: number;
  notesCreated: number;
  checkins: number;
  focusMinutes: number;
}
interface ReviewData {
  from: string;
  to: string;
  days: number;
  daily: DayStat[];
  totals: {
    tasksDone: number;
    notesCreated: number;
    checkins: number;
    focusMinutes: number;
    activeDays: number;
  };
  habits: Array<{ id: string; name: string; completedDays: number; rate: number; streak: number }>;
}

const days = ref(7);
const data = ref<ReviewData | null>(null);
const error = ref('');

async function load() {
  try {
    data.value = await api<ReviewData>(`/review?days=${days.value}`);
    error.value = '';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '复盘数据加载失败';
  }
}
function setDays(value: number) {
  days.value = value;
  void load();
}
function maxValue(): number {
  return Math.max(1, ...(data.value?.daily ?? []).map((d) => d.tasksDone + d.notesCreated + d.checkins));
}
onMounted(load);
</script>

<template>
  <section class="card">
    <div class="row">
      <h2>复盘仪表盘</h2>
      <span class="spacer"></span>
      <button class="secondary" :class="{ active: days === 7 }" @click="setDays(7)">近 7 天</button>
      <button class="secondary" :class="{ active: days === 30 }" @click="setDays(30)">近 30 天</button>
    </div>
    <p v-if="error" class="error">{{ error }}</p>
    <template v-if="data">
      <p><small>{{ data.from }} 至 {{ data.to }} · 有记录 {{ data.totals.activeDays }} 天</small></p>
      <div class="stats">
        <div class="stat"><strong>{{ data.totals.tasksDone }}</strong><small>完成任务</small></div>
        <div class="stat"><strong>{{ data.totals.notesCreated }}</strong><small>新增记忆</small></div>
        <div class="stat"><strong>{{ data.totals.checkins }}</strong><small>习惯打卡</small></div>
        <div class="stat"><strong>{{ data.totals.focusMinutes }}</strong><small>专注分钟</small></div>
      </div>

      <h3>每日节奏</h3>
      <div class="chart">
        <div v-for="d in data.daily" :key="d.date" class="bar-wrap" :title="`${d.date}：完成 ${d.tasksDone}，记录 ${d.notesCreated}，打卡 ${d.checkins}`">
          <div class="bar" :style="{ height: `${((d.tasksDone + d.notesCreated + d.checkins) / maxValue()) * 100}%` }"></div>
          <small>{{ d.date.slice(5) }}</small>
        </div>
      </div>

      <h3>习惯完成率</h3>
      <div v-for="h in data.habits" :key="h.id" class="habit">
        <span>{{ h.name }}</span>
        <div class="track"><div class="fill" :style="{ width: `${h.rate}%` }"></div></div>
        <small>{{ h.completedDays }}/{{ data.days }} 天 · 连续 {{ h.streak }} 天</small>
      </div>
      <p v-if="!data.habits.length"><small>还没有习惯数据，去「今日」页创建一个。</small></p>
    </template>
  </section>
</template>

<style scoped>
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 10px; margin: var(--d-3) 0; }
.stat { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-3); padding: 14px; text-align: center; }
.stat strong { display: block; font-family: var(--serif); font-size: 26px; color: var(--primary); font-variant-numeric: tabular-nums; }
h3 { font-family: var(--serif); font-size: 16px; margin: var(--d-3) 0 8px; color: var(--text); }
.chart { display: flex; gap: 6px; align-items: end; height: 170px; padding: 8px 0; overflow-x: auto; }
.bar-wrap { flex: 1 0 18px; min-width: 18px; height: 100%; display: flex; flex-direction: column; justify-content: end; align-items: center; }
.bar { width: 100%; min-height: 2px; border-radius: var(--radius-1) var(--radius-1) 0 0; background: var(--primary); }
.bar-wrap small { font-size: 10px; color: var(--muted); margin-top: 4px; }
.habit { display: grid; grid-template-columns: 130px 1fr 140px; gap: 10px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--border); }
.habit:last-child { border-bottom: 0; }
.track { height: 8px; background: var(--surface-2); border-radius: 999px; overflow: hidden; }
.fill { height: 100%; background: var(--primary); }
button.active { color: var(--primary); border-color: var(--primary); background: var(--primary-soft); }
@media (max-width: 520px) { .habit { grid-template-columns: 1fr; gap: 4px; } }
</style>
