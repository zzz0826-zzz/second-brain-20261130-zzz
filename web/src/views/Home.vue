<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api } from '../api';
import CaptureBar from '../components/CaptureBar.vue';
import SyncBadge from '../components/SyncBadge.vue';
import ConflictCard from '../components/ConflictCard.vue';
import TodayBoard from '../components/TodayBoard.vue';
import DataTools from '../components/DataTools.vue';
import { syncClient, type Task } from '../services/sync-client';
import { isVisible, type LayoutConfig } from '../services/layout';
import type { WorkspaceConfig } from '../services/workspace';

const props = defineProps<{
  user: { id: string; email: string; nickname: string };
  verificationEnabled: boolean;
  layout: LayoutConfig;
  workspace?: WorkspaceConfig;
}>();
const emit = defineEmits<{ (e: 'logout'): void }>();

interface SessionItem {
  id: string;
  device: string | null;
  ip: string | null;
  lastSeenAt: string;
  createdAt: string;
}

const sessions = ref<SessionItem[]>([]);
const message = ref('');
const error = ref('');
const oldPassword = ref('');
const newPassword = ref('');
const confirmWord = ref('');

const version = ref(0);
const unsubscribe = syncClient.subscribe(() => { version.value++; });
const syncState = computed(() => {
  version.value;
  return {
    status: syncClient.status,
    lastSync: syncClient.lastSync,
    pending: syncClient.pending,
    notice: syncClient.notice,
    pauseReason: syncClient.pauseReason,
    queueItems: syncClient.queueItems,
  };
});
const taskList = computed(() => { version.value; return [...syncClient.tasks]; });
const conflictList = computed(() => { version.value; return syncClient.conflicts; });
const newTaskTitle = ref('');

function show(module: string) {
  return isVisible(props.layout, module);
}

/** 从会话设备标识解析可读的设备名，避免只显示一长串 UA。 */
function deviceLabel(s: SessionItem): string {
  const ua = s.device || '';
  if (/iPhone|iPad/i.test(ua)) return ua.match(/iPhone|iPad/)?.[0] || 'Apple 设备';
  if (/Android/i.test(ua)) return `Android ${ua.match(/Android [\d.]+/)?.[0]?.replace('Android ', '') || ''}`.trim();
  if (/Mac OS/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows 电脑';
  return ua.slice(0, 24) || '未知设备';
}

async function addTask() {
  const title = newTaskTitle.value.trim();
  if (!title) return;
  newTaskTitle.value = '';
  await syncClient.createTask(title);
}
function toggleTask(task: Task) {
  void syncClient.updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' });
}
function removeTask(task: Task) {
  void syncClient.deleteTask(task.id);
}
function resolveConflict(index: number, choice: 'server' | 'client') {
  void syncClient.resolveConflict(index, choice);
}

onUnmounted(() => unsubscribe());

async function loadSessions() {
  try {
    const res = await api<{ items: SessionItem[] }>('/auth/sessions');
    sessions.value = res.items;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '会话加载失败';
  }
}
onMounted(async () => {
  await loadSessions();
  await syncClient.init();
});

function feedback(text: string) {
  message.value = text;
  error.value = '';
}

async function revokeOthers() {
  try {
    const res = await api<{ revoked: number }>('/auth/sessions/others', { method: 'DELETE' });
    feedback(`已撤销 ${res.revoked} 个其他设备会话`);
    await loadSessions();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '撤销失败';
  }
}

async function revoke(id: string) {
  try {
    await api(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    feedback('会话已撤销');
    await loadSessions();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '撤销失败';
  }
}

async function changePassword() {
  try {
    await api('/auth/password', {
      method: 'PATCH',
      body: JSON.stringify({ oldPassword: oldPassword.value, newPassword: newPassword.value }),
    });
    oldPassword.value = '';
    newPassword.value = '';
    feedback('密码已修改，其他设备已下线');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '修改失败';
  }
}

async function deleteAccount() {
  if (confirmWord.value !== 'DELETE') {
    error.value = '请输入 DELETE 确认注销';
    return;
  }
  if (!window.confirm('注销后当前账号数据将被清除，确定继续？')) return;
  try {
    await api('/auth/account', {
      method: 'DELETE',
      body: JSON.stringify({ confirmWord: confirmWord.value }),
    });
    emit('logout');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '注销失败';
  }
}
</script>

<template>
  <template v-for="id in layout.order" :key="id">
    <section v-if="id === 'account' && show('account')" class="card">
      <div class="row">
        <span class="badge">S1 · 账号骨架</span>
        <span class="badge">在线模式</span>
      </div>
      <h1 style="margin-top: 12px">{{ user.nickname }}</h1>
      <p><small>{{ user.email }} · ID {{ user.id.slice(0, 8) }}</small></p>
      <p v-if="!verificationEnabled" class="notice">邮箱验证暂未启用。</p>
      <div class="row">
        <button class="secondary" @click="emit('logout')">退出登录</button>
      </div>
      <p v-if="message" style="color: var(--ok)">{{ message }}</p>
      <p v-if="error" class="error">{{ error }}</p>
    </section>

    <CaptureBar v-else-if="id === 'capture' && show('capture')" @toast="message = $event" />

    <template v-else-if="id === 'sync' && show('sync')">
      <SyncBadge
        :status="syncState.status"
        :last-sync="syncState.lastSync"
        :pending="syncState.pending"
        :pause-reason="syncState.pauseReason"
        :queue-items="syncState.queueItems"
        @sync="syncClient.syncNow()"
        @retry="syncClient.retryOne($event)"
        @remove="syncClient.removeOne($event)"
      />
      <p v-if="syncState.notice" class="notice">{{ syncState.notice }}</p>
    </template>

    <TodayBoard v-else-if="id === 'today' && show('today')" @toast="message = $event" />

    <template v-else-if="id === 'tasks' && show('tasks')">
      <section class="card">
        <h2>同步验证 · 任务</h2>
        <p><small>在此增删任务即可验证手机与电脑的实时同步；完整任务界面在 S3 提供。</small></p>
        <div class="row">
          <input
            v-model="newTaskTitle"
            placeholder="输入任务标题，回车添加"
            maxlength="300"
            @keydown.enter="addTask"
          />
          <button @click="addTask">添加</button>
        </div>
        <ul class="list">
          <li v-for="task in taskList" :key="task.id">
            <span :style="task.status === 'done' ? { textDecoration: 'line-through', opacity: 0.55 } : undefined">
              {{ task.title }} <small>· {{ task.priority }} · {{ task.rev }}</small>
            </span>
            <span class="row">
              <button class="secondary" @click="toggleTask(task)">{{ task.status === 'done' ? '取消完成' : '完成' }}</button>
              <button class="danger" @click="removeTask(task)">删除</button>
            </span>
          </li>
          <li v-if="!taskList.length"><small>还没有任务，添加一条试试。</small></li>
        </ul>
      </section>
      <ConflictCard
        v-for="(conflict, index) in conflictList"
        :key="conflict.clientOpId"
        :conflict="conflict"
        @resolve="resolveConflict(index, $event)"
      />
    </template>

    <section v-else-if="id === 'sessions' && show('sessions')" class="card" data-testid="sessions-card">
      <h2>设备会话 <span class="badge" data-testid="session-count">{{ sessions.length }} 台在线</span></h2>
      <p><small>当前账号在所有设备上的有效会话，可撤销任意一台。设备名由浏览器标识解析，可能与你所记的名称略有差异。</small></p>
      <ul class="list">
        <li v-for="s in sessions" :key="s.id">
          <span>{{ deviceLabel(s) }} · {{ s.ip || '无 IP' }}<br /><small>最近活动 {{ new Date(s.lastSeenAt).toLocaleString() }}</small></span>
          <button class="secondary" @click="revoke(s.id)">撤销</button>
        </li>
        <li v-if="!sessions.length"><small>没有有效会话</small></li>
      </ul>
      <button class="secondary" @click="revokeOthers">撤销其他所有设备</button>
    </section>

    <section v-else-if="id === 'security' && show('security')" class="card">
      <h2>修改密码</h2>
      <label for="old-pw">当前密码</label>
      <input id="old-pw" v-model="oldPassword" type="password" autocomplete="current-password" />
      <label for="new-pw">新密码（≥8 位，含字母和数字）</label>
      <input id="new-pw" v-model="newPassword" type="password" autocomplete="new-password" />
      <div class="row" style="margin-top: 14px"><button @click="changePassword">保存新密码</button></div>
    </section>

    <template v-else-if="id === 'data' && show('data')">
      <DataTools :workspace="workspace" @toast="message = $event" />
      <section class="card">
        <h2>数据主权</h2>
        <p><small>用户协议与隐私政策条款由站点管理员填写。注销账号后数据进入冷静期再物理清除。</small></p>
        <label for="confirm-word">注销账号需输入确认词 DELETE</label>
        <input id="confirm-word" v-model="confirmWord" autocomplete="off" />
        <div class="row" style="margin-top: 14px"><button class="danger" @click="deleteAccount">注销账号</button></div>
      </section>
    </template>
  </template>
</template>
