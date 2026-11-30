<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import CaptureBar from '../components/CaptureBar.vue';
import StatePanel from '../components/StatePanel.vue';
import { useChunked } from '../composables/useChunked';
import { syncClient, type Task } from '../services/sync-client';

const emit = defineEmits<{ (e: 'toast', text: string): void }>();
const mode = ref<'timeline' | 'matrix'>('timeline');
const version = ref(0);
const unsubscribe = syncClient.subscribe(() => { version.value++; });
// 返回新数组引用：Vue 3.4+ 的 computed 对同引用结果不做下游通知
const tasks = computed(() => { version.value; return [...syncClient.tasks]; });
const focus = ref<{ id: string; left: number; timer: number } | null>(null);
const dragId = ref('');
const metaError = ref<'error' | 'forbidden' | null>(null);
const chunk = useChunked(() => tasks.value, 50);

const priorityLabel: Record<string, string> = { high: '高', medium: '中', low: '低' };

async function loadMeta() {
  try {
    const res = await api<{ items: Task[] }>('/tasks/view');
    for (const item of res.items) {
      const local = syncClient.tasks.find((t) => t.id === item.id);
      if (local) {
        local.tags = item.tags ?? [];
        local.children = item.children ?? [];
        local.sortOrder = item.sortOrder ?? 0;
      }
    }
    version.value++;
  } catch (e) {
    // 离线时只用本地缓存；其余失败显式给出错误态
    const status = (e as { status?: number }).status;
    if (syncClient.status !== 'offline') metaError.value = status === 403 ? 'forbidden' : 'error';
  }
}
onMounted(() => { void loadMeta(); });

function dateKey(task: Task): string {
  if (!task.dueDate) return '未安排';
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const tomorrow = new Date(today.getTime() + 86400000);
  const tomorrowStr = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
  if (task.dueDate === todayStr) return '今天';
  if (task.dueDate === tomorrowStr) return '明天';
  if (task.dueDate < todayStr) return '已逾期';
  return task.dueDate;
}

const groups = computed(() => {
  const map = new Map<string, Task[]>();
  for (const task of chunk.visible.value) {
    const key = dateKey(task);
    map.set(key, [...(map.get(key) ?? []), task]);
  }
  const order = ['已逾期', '今天', '明天', '未安排'];
  return [...map.entries()].sort((a, b) => {
    const ai = order.indexOf(a[0]), bi = order.indexOf(b[0]);
    if (ai >= 0 && bi >= 0) return ai - bi;
    if (ai >= 0) return -1;
    if (bi >= 0) return 1;
    return a[0].localeCompare(b[0]);
  });
});

const quadrants = computed(() => {
  const today = new Date().toISOString().slice(0, 10);
  const soon = (t: Task) => Boolean(t.dueDate && t.dueDate <= today);
  const map: Record<string, Task[]> = { '重要且紧急': [], '重要不紧急': [], '紧急不重要': [], '不紧急不重要': [] };
  for (const t of chunk.visible.value) {
    const important = t.priority === 'high';
    const urgent = soon(t);
    map[important && urgent ? '重要且紧急' : important ? '重要不紧急' : urgent ? '紧急不重要' : '不紧急不重要'].push(t);
  }
  return map;
});

function toggle(task: Task) {
  void syncClient.updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' });
}
function remove(task: Task) {
  void syncClient.deleteTask(task.id);
  emit('toast', '已删除任务');
}
function startFocus(task: Task) {
  if (focus.value) { window.clearInterval(focus.value.timer); }
  const timer = window.setInterval(() => {
    if (focus.value) focus.value.left--;
    if (focus.value && focus.value.left <= 0) {
      window.clearInterval(timer);
      const done = focus.value;
      focus.value = null;
      void api('/pomodoros', {
        method: 'POST',
        body: JSON.stringify({
          clientOpId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          taskId: done.id, startedAt: new Date(Date.now() - 25 * 60000).toISOString(),
          endedAt: new Date().toISOString(), durationSec: 1500,
        }),
      }).then(() => emit('toast', '番茄钟完成，已写入专注记录')).catch(() => emit('toast', '番茄钟完成，写入失败'));
    }
  }, 1000);
  focus.value = { id: task.id, left: 1500, timer };
  emit('toast', '番茄钟开始：25 分钟');
}
function stopFocus() {
  if (focus.value) window.clearInterval(focus.value.timer);
  focus.value = null;
}
function clock(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
async function drop(target: Task) {
  if (!dragId.value || dragId.value === target.id) return;
  const list = [...tasks.value];
  const from = list.findIndex((t) => t.id === dragId.value);
  const to = list.findIndex((t) => t.id === target.id);
  if (from < 0 || to < 0) return;
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved!);
  const items = list.map((t, i) => ({ id: t.id, sortOrder: i }));
  try {
    await api('/tasks/reorder', {
      method: 'POST',
      body: JSON.stringify({ clientOpId: `${Date.now()}-reorder`, items }),
    });
    emit('toast', '排序已保存并同步');
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '排序保存失败');
  }
  dragId.value = '';
}
</script>

<template>
  <CaptureBar @toast="emit('toast', $event)" />

  <section class="card">
    <div class="row">
      <h2 style="margin: 0">任务</h2>
      <div class="row" style="margin-left: auto">
        <button class="secondary" :class="{ active: mode === 'timeline' }" @click="mode = 'timeline'">时间轴</button>
        <button class="secondary" :class="{ active: mode === 'matrix' }" @click="mode = 'matrix'">四象限</button>
      </div>
    </div>

    <div v-if="focus" class="notice focusbar">
      专注中：{{ tasks.find((t) => t.id === focus?.id)?.title }} · {{ clock(focus.left) }}
      <button class="secondary" @click="stopFocus">停止</button>
    </div>

    <StatePanel
      v-if="syncClient.status === 'syncing' && !tasks.length"
      kind="skeleton"
      :rows="4"
    />
    <StatePanel
      v-else-if="metaError && !tasks.length"
      :kind="metaError"
      :retry="metaError === 'error'"
      @retry="metaError = null; void loadMeta()"
    />
    <StatePanel
      v-else-if="syncClient.status === 'offline' && !tasks.length"
      kind="offline"
    />
    <StatePanel v-else-if="!tasks.length" kind="empty" />

    <template v-if="mode === 'timeline'">
      <div v-for="[name, list] in groups" :key="name" class="group">
        <h3>{{ name }} <small>{{ list.length }}</small></h3>
        <div
          v-for="task in list"
          :key="task.id"
          class="task-row"
          :class="[`p-${task.priority}`, { done: task.status === 'done', dragging: dragId === task.id }]"
          draggable="true"
          @dragstart="dragId = task.id"
          @dragend="dragId = ''"
          @dragover.prevent
          @drop="drop(task)"
        >
          <input type="checkbox" :checked="task.status === 'done'" @change="toggle(task)" />
          <div class="body">
            <strong>{{ task.title }}</strong>
            <span class="meta">
              {{ priorityLabel[task.priority] || '中' }} 优先级
              <template v-if="task.tags?.length"> · {{ task.tags.map((t) => '#' + t).join(' ') }}</template>
              <template v-if="task.children?.length"> · {{ task.children.length }} 个子任务</template>
              <template v-if="task.recurrence"> · 重复</template>
            </span>
            <small v-if="task.note">{{ task.note }}</small>
          </div>
          <button class="secondary" @click="startFocus(task)">专注</button>
          <button class="danger" @click="remove(task)">删除</button>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="matrix">
        <div v-for="(list, name) in quadrants" :key="name" class="quadrant">
          <h3>{{ name }} <small>{{ list.length }}</small></h3>
          <div v-for="task in list" :key="task.id" class="task-row" :class="[`p-${task.priority}`, { done: task.status === 'done' }]">
            <input type="checkbox" :checked="task.status === 'done'" @change="toggle(task)" />
            <div class="body"><strong>{{ task.title }}</strong><span class="meta">{{ task.dueDate || '未安排' }}</span></div>
          </div>
        </div>
      </div>
    </template>
    <button v-if="chunk.hasMore.value" class="secondary load-more" @click="chunk.more()">
      加载更多（剩余 {{ chunk.remaining.value }} 条）
    </button>
  </section>
</template>

<style scoped>
.group { margin-top: var(--d-3); }
.group h3, .quadrant h3 { font-family: var(--font-family); font-size: 13px; font-weight: 600; margin: 0 0 8px; color: var(--muted); }
.task-row { display: flex; align-items: center; gap: 10px; padding: 11px 12px; border-left: 3px solid var(--border); background: var(--surface-float); margin-bottom: 6px; border-radius: var(--radius-2); box-shadow: var(--shadow-1); transition: opacity .18s ease, transform .18s ease, background .18s ease; }
.task-row:hover { background: var(--surface); }
.task-row.p-high { border-left-color: var(--danger); }
.task-row.p-medium { border-left-color: var(--warn); }
.task-row.p-low { border-left-color: var(--ok); }
.task-row.done { opacity: .5; }
.task-row.done strong { text-decoration: line-through; }
.task-row.dragging { opacity: .35; }
.task-row .body { flex: 1; min-width: 0; }
.task-row .body strong { display: block; font-size: 13.5px; }
.meta { display: block; font-size: 11.5px; color: var(--muted); margin-top: 3px; }
.task-row .body small { display: block; color: var(--muted); margin-top: 3px; }
.matrix { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.quadrant { padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-3); background: var(--bg); }
.focusbar { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
.hint { color: var(--muted); font-size: 13px; }
button.active { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }
@media (max-width: 768px) { .matrix { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { .task-row { transition: none; } }
</style>
