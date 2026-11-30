<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { syncClient, type AppNotification } from '../services/sync-client';

interface NotificationItem extends AppNotification {
  title: string;
  body: string;
  createdAt?: string;
}

const emit = defineEmits<{ (e: 'toast', text: string): void }>();

const open = ref(false);
const items = ref<NotificationItem[]>([]);
const unread = ref(0);

const unreadItems = computed(() => items.value.filter((n) => !n.readAt));

async function load() {
  try {
    const res = await api<{ items: NotificationItem[]; unread: number }>('/notification-center');
    items.value = res.items;
    unread.value = res.unread;
  } catch {
    // 通知加载失败不打断主流程
  }
}

async function scan() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    await api('/notifications/scan', { method: 'POST', body: JSON.stringify({ date: day }) });
    await load();
    await syncClient.pull();
  } catch {
    // 扫描失败静默，下次打开再试
  }
}

async function markRead(n: NotificationItem) {
  if (n.readAt) return;
  await syncClient.markNotificationRead(n.id);
  n.readAt = new Date().toISOString();
  unread.value = Math.max(0, unread.value - 1);
}

function dismiss(n: NotificationItem) {
  void syncClient.deleteEntity('notification', n.id).then(() => {
    items.value = items.value.filter((x) => x.id !== n.id);
    if (!n.readAt) unread.value = Math.max(0, unread.value - 1);
  });
}

function toggle() {
  open.value = !open.value;
  if (open.value) void scan();
}

onMounted(load);
</script>

<template>
  <div class="bell-wrap">
    <button class="bell" :aria-label="`通知，${unread} 条未读`" @click="toggle">
      🔔
      <span v-if="unread" class="dot" data-testid="unread-badge">{{ unread > 99 ? '99+' : unread }}</span>
    </button>
    <div v-if="open" class="panel" role="dialog" aria-label="通知中心">
      <div class="panel-head">
        <strong>通知中心</strong>
        <span class="spacer"></span>
        <small>{{ unread }} 条未读</small>
        <button class="link" @click="open = false" aria-label="关闭">✕</button>
      </div>
      <ul class="notices">
        <li v-for="n in items" :key="n.id" :class="{ unread: !n.readAt }">
          <div class="notice-body" @click="markRead(n)">
            <strong>{{ n.title || '(无标题)' }}</strong>
            <p v-if="n.body">{{ n.body }}</p>
            <small>{{ n.createdAt || n.dueAt || '' }}</small>
          </div>
          <button class="link" :aria-label="`删除 ${n.title}`" @click="dismiss(n)">删除</button>
        </li>
        <li v-if="!items.length"><small>暂无通知，打开时会自动检查今日到期任务。</small></li>
      </ul>
      <div class="panel-foot">
        <small>共 {{ unreadItems.length }} 条未读 · 点击通知标记已读</small>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bell-wrap { position: relative; }
.bell { position: relative; min-height: 40px; padding: 8px 12px; font-size: 17px; }
.dot { position: absolute; top: -6px; right: -8px; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 9px; background: var(--danger); color: #fff; font-size: 11px; line-height: 18px; }
.panel { position: absolute; right: 0; top: 48px; width: min(360px, 88vw); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); z-index: 80; overflow: hidden; }
.panel-head, .panel-foot { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--border); }
.panel-foot { border-bottom: 0; border-top: 1px solid var(--border); }
.spacer { flex: 1; }
.link { min-height: 0; padding: 2px 6px; background: transparent; color: var(--primary); font-size: 12px; }
.notices { list-style: none; padding: 0; margin: 0; max-height: 340px; overflow-y: auto; }
.notices li { display: flex; gap: 8px; align-items: flex-start; padding: 10px 14px; border-bottom: 1px solid var(--border); }
.notices li.unread { background: color-mix(in srgb, var(--primary) 6%, transparent); }
.notice-body { flex: 1; cursor: pointer; min-width: 0; }
.notice-body strong { font-size: 13px; }
.notice-body p { margin: 3px 0; font-size: 12px; color: var(--muted); }
.notice-body small { font-size: 11px; color: var(--muted); }
</style>
