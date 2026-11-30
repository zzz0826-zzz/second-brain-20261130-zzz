<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api } from './api';
import Home from './views/Home.vue';
import Login from './views/Login.vue';
import Register from './views/Register.vue';
import Tasks from './views/Tasks.vue';
import Notes from './views/Notes.vue';
import ReviewBoard from './views/ReviewBoard.vue';
import CommandPalette from './components/CommandPalette.vue';
import Onboarding from './components/Onboarding.vue';
import NotificationBell from './components/NotificationBell.vue';
import ThemeLab from './components/ThemeLab.vue';
import LayoutEditor from './components/LayoutEditor.vue';
import QrPairing from './components/QrPairing.vue';
import InstallGuide from './components/InstallGuide.vue';
import { syncClient } from './services/sync-client';
import { applyTheme, DEFAULT_THEME, type ThemeConfig } from './services/theme';
import { DEFAULT_LAYOUT, normalizeLayout, type LayoutConfig } from './services/layout';
import WorkspaceSettings from './components/WorkspaceSettings.vue';
import {
  DEFAULT_WORKSPACE, displayName, displayEmoji, pageTitle, type WorkspaceConfig,
} from './services/workspace';

type View = 'loading' | 'login' | 'register' | 'home';
type Tab = 'home' | 'tasks' | 'notes' | 'habits' | 'review' | 'more';
interface User { id: string; email: string; nickname: string }
interface ListRow {
  id: string;
  title: string;
  subtitle: string;
  color: string;
  date: string;
  done?: boolean;
  tag?: string;
  target?: Tab;
}

const view = ref<View>('loading');
const user = ref<User | null>(null);
const verificationEnabled = ref(false);
const tab = ref<Tab>('home');
const tabs: Tab[] = ['home', 'tasks', 'notes', 'habits', 'review', 'more'];
const mobileTabs: Tab[] = ['home', 'tasks', 'notes', 'review'];
const commandOpen = ref(false);
const onboardingOpen = ref(false);
const themeOpen = ref(false);
const layoutOpen = ref(false);
const pairOpen = ref(false);
const lanMode = ref(false);
const isOffline = ref(false);
const installAvailable = ref(false);
const installGuideRef = ref<InstanceType<typeof InstallGuide> | null>(null);
// 手机扫码落地页 ?pair=<token>：token 只做配对标记，绝不等于登录态
const pairToken = ref('');
const pairState = ref<'none' | 'valid' | 'invalid' | 'done'>('none');
const pairReason = ref('');
const themeConfig = ref<ThemeConfig>({ ...DEFAULT_THEME });
const layoutConfig = ref<LayoutConfig>({ ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], hidden: [] });
const workspaceConfig = ref<WorkspaceConfig>({ ...DEFAULT_WORKSPACE });
const workspaceOpen = ref(false);
const toastText = ref('');
const keyword = ref('');
const activeChip = ref('全部');
const selectedKey = ref('');
const dataVersion = ref(0);
let toastTimer: number | undefined;

function showToast(text: string) {
  toastText.value = text;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toastText.value = ''; }, 3000);
}

/** 主题来源优先级：服务端偏好 > 本地同步缓存 > 默认；跨端 change 由订阅自动应用。 */
async function loadTheme() {
  try {
    const res = await api<{ theme: ThemeConfig }>('/theme');
    themeConfig.value = res.theme;
  } catch {
    const cached = syncClient.preferences.theme as ThemeConfig | undefined;
    if (cached) themeConfig.value = { ...DEFAULT_THEME, ...cached };
  }
  applyTheme(themeConfig.value);
}

/** 布局来源优先级：服务端偏好 > 同步缓存 > 默认；编辑预览只改内存、保存才落库。 */
async function loadLayout() {
  try {
    const res = await api<{ layout: LayoutConfig }>('/layout');
    layoutConfig.value = normalizeLayout(res.layout);
  } catch {
    const cached = syncClient.preferences.layout;
    if (cached) layoutConfig.value = normalizeLayout(cached);
  }
}

/** 工作台名来源优先级：服务端偏好 > 本地同步缓存 > 默认；跨端 change 由订阅自动应用。 */
async function loadWorkspace() {
  try {
    const res = await api<{ workspace: WorkspaceConfig }>('/workspace');
    workspaceConfig.value = res.workspace;
  } catch {
    const cached = syncClient.preferences.workspace as WorkspaceConfig | undefined;
    if (cached?.name) workspaceConfig.value = cached;
  }
  applyDocumentTitle();
}

const brandName = computed(() => displayName(workspaceConfig.value));
const brandEmoji = computed(() => displayEmoji(workspaceConfig.value));

/** 单一来源：所有页面标题都经这里写入 document.title。 */
function applyDocumentTitle() {
  document.title = pageTitle(titleMap[tab.value] ?? null, workspaceConfig.value);
  // iOS 添加到主屏幕时读取此 meta 作为图标名；改名后需重新添加才生效。
  const meta = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
  if (meta) meta.content = displayName(workspaceConfig.value);
}

let unsubTheme: (() => void) | null = null;
let unsubData: (() => void) | null = null;
function watchSync() {
  unsubTheme?.();
  unsubData?.();
  unsubTheme = syncClient.subscribe(() => {
    const remote = syncClient.preferences.theme as ThemeConfig | undefined;
    if (remote && JSON.stringify(remote) !== JSON.stringify(themeConfig.value)) {
      themeConfig.value = { ...DEFAULT_THEME, ...remote };
      applyTheme(themeConfig.value);
    }
    const remoteLayout = syncClient.preferences.layout;
    if (remoteLayout) {
      const next = normalizeLayout(remoteLayout);
      if (JSON.stringify(next) !== JSON.stringify(layoutConfig.value)) layoutConfig.value = next;
    }
    const remoteWorkspace = syncClient.preferences.workspace as WorkspaceConfig | undefined;
    if (remoteWorkspace?.name && JSON.stringify(remoteWorkspace) !== JSON.stringify(workspaceConfig.value)) {
      workspaceConfig.value = remoteWorkspace;
      applyDocumentTitle();
    }
  });
  unsubData = syncClient.subscribe(() => { dataVersion.value++; });
}

async function refreshMe() {
  try {
    const res = await api<{ user: User; emailVerificationEnabled: boolean }>('/auth/me');
    user.value = res.user;
    verificationEnabled.value = res.emailVerificationEnabled;
    view.value = 'home';
    await Promise.all([loadTheme(), loadLayout(), loadWorkspace()]);
    watchSync();
    try { onboardingOpen.value = localStorage.getItem('wb_onboarded_v1') !== '1'; } catch { /* 忽略存储限制 */ }
  } catch {
    user.value = null;
    view.value = 'login';
  }
}
function onKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    commandOpen.value = !commandOpen.value;
  }
}
async function installPwa() {
  await installGuideRef.value?.install();
}
function onInstallAvailability(available: boolean) {
  installAvailable.value = available;
}
async function checkUpdate() {
  const update = (window as Window & { __wbPwaUpdate?: () => Promise<boolean> }).__wbPwaUpdate;
  if (!update) { showToast('当前环境不支持 PWA 更新'); return; }
  try {
    const hasUpdate = await update();
    showToast(hasUpdate ? '发现新版本，正在为你更新…' : '已是最新版本');
  } catch {
    showToast('检查更新失败，请稍后重试');
  }
}
async function loadInstance() {
  try {
    const res = await fetch('/api/v1/instance');
    if (res.ok) {
      const data = await res.json() as { lan?: boolean };
      lanMode.value = Boolean(data.lan);
    }
  } catch {
    lanMode.value = false;
  }
}

/** 扫码落地：读取 ?pair= 并校验。不签发会话、不返回任何用户数据，只提示「登录后完成配对」。 */
async function loadPairLanding() {
  const token = new URLSearchParams(window.location.search).get('pair');
  if (!token) return;
  pairToken.value = token;
  try {
    const res = await api<{ valid: boolean; reason?: string }>(
      `/pair/check?pair=${encodeURIComponent(token)}`
    );
    if (res.valid) pairState.value = 'valid';
    else { pairState.value = 'invalid'; pairReason.value = res.reason ?? 'PAIR_INVALID'; }
  } catch {
    pairState.value = 'invalid';
    pairReason.value = 'PAIR_INVALID';
  }
}

/** 登录/注册成功后，若来自配对链接则消费 token 建立标记。不改变数据归属。 */
async function consumePairAfterLogin() {
  if (!pairToken.value || pairState.value !== 'valid') return;
  try {
    await api('/pair/consume', {
      method: 'POST',
      body: JSON.stringify({ token: pairToken.value, device: navigator.userAgent.slice(0, 120) }),
    });
    pairState.value = 'done';
    // 清除 URL 上的 token，避免刷新后重复展示
    const url = new URL(window.location.href);
    url.searchParams.delete('pair');
    window.history.replaceState({}, '', url.toString());
    showToast('配对成功：已与发起设备建立关联');
  } catch (e) {
    pairState.value = 'invalid';
    pairReason.value = e instanceof Error ? e.message : '配对失败';
  }
}

function syncOffline() {
  isOffline.value = !navigator.onLine || (window as Window & { __WB_OFFLINE__?: number }).__WB_OFFLINE__ === 1;
}
onMounted(() => {
  void loadInstance();
  void loadPairLanding();
  void refreshMe();
  syncOffline();
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('online', syncOffline);
  window.addEventListener('offline', syncOffline);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('online', syncOffline);
  window.removeEventListener('offline', syncOffline);
  unsubTheme?.();
  unsubData?.();
});

async function onLoggedIn(u: User) {
  user.value = u;
  view.value = 'home';
  await consumePairAfterLogin();
}
async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } finally {
    syncClient.destroy();
    user.value = null;
    view.value = 'login';
  }
}

async function navigate(payload: { kind: string; id: string }) {
  if (payload.kind === 'task') tab.value = 'tasks';
  else if (payload.kind === 'note') tab.value = 'notes';
  else if (payload.kind === 'habit') tab.value = 'home';
  else if (payload.id === 'cmd:review') tab.value = 'review';
  else if (payload.id === 'cmd:sync') {
    tab.value = 'home';
    await syncClient.syncNow();
    showToast('已同步');
  } else tab.value = 'home';
}

function go(next: Tab) {
  tab.value = next;
  activeChip.value = '全部';
  keyword.value = '';
  selectedKey.value = '';
  applyDocumentTitle();
}

const titleMap: Record<Tab, string> = {
  home: '今日', tasks: '任务', notes: '记忆', habits: '习惯', review: '复盘', more: '更多',
};
const pathMap: Record<Tab, string> = {
  home: '今日 · 工作区', tasks: '任务 / 列表', notes: '记忆 / 全部笔记',
  habits: '习惯 / 打卡', review: '复盘 / 趋势', more: '更多 / 设置与工具',
};
const chipMap: Record<Tab, string[]> = {
  home: ['全部', '今天', '笔记'],
  tasks: ['全部', '今天', '重要', '已完成'],
  notes: ['全部', '想法', '备忘', '偏好', '其他'],
  habits: ['全部'],
  review: ['7 天', '30 天'],
  more: ['全部'],
};
const priorityColor: Record<string, string> = { high: 'var(--danger)', medium: 'var(--warn)', low: 'var(--ok)' };
const priorityLabel: Record<string, string> = { high: '高', medium: '中', low: '低' };
const categoryColor: Record<string, string> = {
  想法: 'var(--tag-idea)', 备忘: 'var(--tag-read)', 偏好: 'var(--tag-life)', 其他: 'var(--tag-work)',
};

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const rows = computed<ListRow[]>(() => {
  dataVersion.value;
  const today = localToday();
  if (tab.value === 'tasks') {
    return [...syncClient.tasks].map((t) => ({
      id: t.id, title: t.title,
      subtitle: `${priorityLabel[t.priority] || '中'} 优先级${t.tags?.length ? ' · ' + t.tags.map((x) => '#' + x).join(' ') : ''}`,
      color: priorityColor[t.priority] || 'var(--ok)', date: t.dueDate?.slice(5) || '未安排',
      done: t.status === 'done', tag: priorityLabel[t.priority] || '中', target: 'tasks' as Tab,
    }));
  }
  if (tab.value === 'notes') {
    return [...syncClient.notes].map((n) => ({
      id: n.id, title: n.title, subtitle: n.content.replace(/[#*`\[\]]/g, '').slice(0, 60) || n.category,
      color: categoryColor[n.category] || 'var(--primary)', date: (n.noteDate || n.updatedAt).slice(5, 10),
      tag: n.category, target: 'notes' as Tab,
    }));
  }
  if (tab.value === 'habits') {
    return [...syncClient.habits].map((h) => ({
      id: h.id, title: h.name, subtitle: h.rule || '每日习惯', color: 'var(--tag-life)',
      date: `${syncClient.habitCheckins.filter((c) => c.habitId === h.id && c.day === today).length ? '已打卡' : '待打卡'}`,
      target: 'home' as Tab,
    }));
  }
  if (tab.value === 'review') {
    return [
      { id: 'rv-tasks', title: '完成任务', subtitle: '近 7 天完成数量', color: 'var(--primary)', date: '', target: 'review' as Tab },
      { id: 'rv-notes', title: '新增记忆', subtitle: '记录与双链增长', color: 'var(--tag-read)', date: '', target: 'review' as Tab },
      { id: 'rv-habits', title: '习惯达标', subtitle: '连续天数与完成率', color: 'var(--tag-life)', date: '', target: 'review' as Tab },
      { id: 'rv-focus', title: '专注时长', subtitle: '番茄钟累计分钟', color: 'var(--warn)', date: '', target: 'review' as Tab },
    ];
  }
  if (tab.value === 'more') {
    return [
      { id: 'more-workspace', title: '工作台名称', subtitle: `${brandName} · 点击自定义名称与图标`, color: 'var(--primary)', date: '', tag: '外观', target: 'more' as Tab },
      { id: 'more-theme', title: '主题与布局', subtitle: '配色、字号、密度与模块顺序', color: 'var(--tag-idea)', date: '', tag: '外观', target: 'more' as Tab },
      { id: 'more-data', title: '导入与导出', subtitle: '备份自己的全部记录', color: 'var(--tag-work)', date: '', tag: '数据', target: 'more' as Tab },
      { id: 'more-sessions', title: '设备与账号', subtitle: '会话管理、修改密码', color: 'var(--tag-read)', date: '', tag: '账号', target: 'more' as Tab },
      { id: 'more-pair', title: '手机配对', subtitle: '扫码打开在线工作台', color: 'var(--tag-life)', date: '', tag: '同步', target: 'more' as Tab },
      { id: 'more-install', title: '安装到主屏幕', subtitle: '像 App 一样全屏使用，离线也能打开', color: 'var(--primary)', date: '', tag: '安装', target: 'more' as Tab },
    ];
  }
  const taskRows = [...syncClient.tasks].filter((t) => t.status !== 'done').slice(0, 4).map((t) => ({
    id: t.id, title: t.title, subtitle: `任务 · ${priorityLabel[t.priority] || '中'}优先级`,
    color: priorityColor[t.priority] || 'var(--ok)', date: t.dueDate?.slice(5) || '', target: 'tasks' as Tab,
  }));
  const noteRows = [...syncClient.notes].slice(0, 3).map((n) => ({
    id: n.id, title: n.title, subtitle: `记忆 · ${n.category}`, color: categoryColor[n.category] || 'var(--tag-read)',
    date: (n.noteDate || n.updatedAt).slice(5, 10), target: 'notes' as Tab,
  }));
  const habitRows = [...syncClient.habits].slice(0, 3).map((h) => ({
    id: h.id, title: h.name, subtitle: '习惯 · 今日打卡', color: 'var(--tag-life)', date: '', target: 'home' as Tab,
  }));
  return [...taskRows, ...noteRows, ...habitRows];
});

const filteredRows = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  const chip = activeChip.value;
  return rows.value.filter((row) => {
    if (q && !`${row.title} ${row.subtitle} ${row.tag || ''}`.toLowerCase().includes(q)) return false;
    if (chip === '全部') return true;
    if (tab.value === 'tasks') {
      if (chip === '今天') return row.date === localToday().slice(5) || row.date === '';
      if (chip === '重要') return row.tag === '高';
      if (chip === '已完成') return Boolean(row.done);
    }
    if (tab.value === 'notes') return row.tag === chip;
    if (tab.value === 'home' && chip === '笔记') return row.subtitle.startsWith('记忆');
    if (tab.value === 'home' && chip === '今天') return row.date === localToday().slice(5) || row.date === '';
    return true;
  });
});

function selectRow(row: ListRow) {
  selectedKey.value = row.id;
  if (row.id === 'more-workspace') workspaceOpen.value = true;
  else if (row.id === 'more-theme') themeOpen.value = true;
  else if (row.id === 'more-data') go('more');
  else if (row.id === 'more-sessions') go('more');
  else if (row.id === 'more-pair') pairOpen.value = true;
  else if (row.id === 'more-install') installGuideRef.value?.open();
  else if (row.target && row.target !== tab.value) go(row.target);
}
</script>

<template>
  <div v-if="lanMode" class="lan-banner" data-testid="lan-banner" role="status">
    <strong>局域网试用模式 · 非加密连接</strong>
    <span>仅用于功能与跨端同步验证，请勿在公共 WiFi 下使用；PWA 安装、语音识别与系统通知不可用。</span>
  </div>

  <div v-if="pairState === 'valid'" class="pair-landing" data-testid="pair-landing" role="status">
    <strong>已收到一次性配对邀请</strong>
    <span v-if="view === 'login' || view === 'register'">请先登录或注册自己的账号，完成后会自动与发起设备建立配对标记。配对不会让你进入他人账号，数据始终按账号隔离。</span>
    <span v-else>正在为你完成配对…</span>
  </div>
  <div v-else-if="pairState === 'invalid'" class="pair-landing warn" data-testid="pair-landing-invalid" role="status">
    <strong>配对链接不可用</strong>
    <span>该链接可能已过期、已使用或已被撤销。请让发起方重新生成一次性配对链接；你仍可照常登录使用自己的账号。</span>
  </div>

  <div v-if="view === 'loading'" class="auth-stage">
    <section class="card auth-card"><p>正在检查登录状态…</p></section>
  </div>

  <div v-else-if="view === 'login' || view === 'register'" class="auth-stage">
    <aside class="auth-intro">
      <div class="auth-mark" data-testid="auth-brand-mark">{{ brandEmoji }}</div>
      <h1 class="serif">把想法放进来，<br /><em>让知识长出来。</em></h1>
      <p data-testid="auth-brand-name">{{ brandName }} · 任务、记忆、习惯与复盘，在同一个账号里跨设备同步。</p>
      <ul>
        <li>三栏浏览：导航 · 列表 · 详情</li>
        <li>纸感阅读：衬线标题与低饱和标签</li>
        <li>双链关联：从一条笔记走向另一条</li>
      </ul>
      <button class="auth-install" data-testid="auth-install" @click="installGuideRef.value?.open()">📲 安装到手机主屏幕</button>
    </aside>
    <Login v-if="view === 'login'" :workspace-name="brandName" @logged-in="onLoggedIn" @go-register="view = 'register'" />
    <Register v-else @logged-in="onLoggedIn" @go-login="view = 'login'" />
  </div>

  <template v-else-if="user">
    <div class="d-shell">
      <aside class="d-nav" aria-label="主导航">
        <div class="brand" data-testid="brand">
          <span class="brand-mark">{{ brandEmoji }}</span>
          <span class="brand-name" data-testid="brand-name" :title="brandName">{{ brandName }}</span>
        </div>

        <nav class="nav-group" aria-label="工作区">
          <p class="nav-sec">工作区</p>
          <button
            v-for="t in tabs"
            :key="t"
            class="nav-item"
            :class="{ 'is-current': tab === t }"
            :aria-label="titleMap[t]"
            :aria-current="tab === t ? 'page' : undefined"
            @click="go(t)"
          >
            <span class="nav-ico" aria-hidden="true">
              <svg v-if="t === 'home'" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
              <svg v-else-if="t === 'tasks'" viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></svg>
              <svg v-else-if="t === 'notes'" viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>
              <svg v-else-if="t === 'habits'" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/></svg>
              <svg v-else-if="t === 'review'" viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>
              <svg v-else viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>
            </span>
            <span class="label">{{ titleMap[t] }}</span>
            <span v-if="t === 'notes'" class="cnt">{{ syncClient.notes.length }}</span>
            <span v-else-if="t === 'tasks'" class="cnt">{{ syncClient.tasks.length }}</span>
          </button>
        </nav>

        <div class="nav-tags" aria-label="标签">
          <p class="nav-sec">标签</p>
          <button class="tag-item" @click="go('notes'); activeChip = '工作'"><span class="tag-dot" style="--c: var(--tag-work)"></span>工作</button>
          <button class="tag-item" @click="go('notes'); activeChip = '备忘'"><span class="tag-dot" style="--c: var(--tag-read)"></span>读书</button>
          <button class="tag-item" @click="go('notes'); activeChip = '偏好'"><span class="tag-dot" style="--c: var(--tag-life)"></span>生活</button>
          <button class="tag-item" @click="go('notes'); activeChip = '想法'"><span class="tag-dot" style="--c: var(--tag-idea)"></span>灵感</button>
        </div>

        <div class="nav-foot">
          <div class="user-row">
            <span class="avatar">{{ user.nickname.slice(0, 1).toUpperCase() }}</span>
            <span class="user-meta"><b>{{ user.nickname }}</b><small>{{ user.email }}</small></span>
          </div>
          <div class="tool-grid">
            <button class="tool" data-testid="theme-open" aria-label="主题实验室" @click="themeOpen = true">主题</button>
            <button class="tool" data-testid="layout-open" aria-label="布局编辑" @click="layoutOpen = true">布局</button>
            <button class="tool" data-testid="pair-open" aria-label="手机配对" @click="pairOpen = true">配对</button>
            <button class="tool" aria-label="命令面板" @click="commandOpen = true">命令</button>
            <button v-if="installAvailable" class="tool" data-testid="pwa-install" aria-label="安装到桌面" @click="installPwa">安装</button>
            <button class="tool" data-testid="pwa-update" aria-label="检查更新" @click="checkUpdate">更新</button>
            <button class="tool" aria-label="引导" @click="onboardingOpen = true">引导</button>
            <button class="tool" aria-label="退出" @click="logout">退出</button>
          </div>
        </div>
      </aside>

      <section class="d-list" aria-label="上下文列表">
        <header class="list-hd">
          <div class="list-title-row">
            <h1>{{ titleMap[tab] }}</h1>
            <span class="list-count num">{{ filteredRows.length }}</span>
          </div>
          <div class="searchbar">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/></svg>
            <input v-model="keyword" :placeholder="`搜索${titleMap[tab]}…`" aria-label="搜索列表" />
          </div>
        </header>
        <div class="chips" aria-label="筛选">
          <button
            v-for="c in chipMap[tab]"
            :key="c"
            class="chip"
            :class="{ on: activeChip === c }"
            @click="activeChip = c"
          >{{ c }}</button>
        </div>
        <div class="list-scroll">
          <button
            v-for="row in filteredRows"
            :key="row.id"
            class="d-item"
            :aria-current="selectedKey === row.id ? 'true' : undefined"
            :style="{ '--c': row.color }"
            @click="selectRow(row)"
          >
            <span class="bar" aria-hidden="true"></span>
            <span class="body">
              <h3>{{ row.title }}</h3>
              <p>{{ row.subtitle }}</p>
              <span class="foot">
                <span v-if="row.tag" class="tag-pill" :style="{ '--c': row.color }">{{ row.tag }}</span>
                <span class="date">{{ row.date }}</span>
              </span>
            </span>
          </button>
          <div v-if="!filteredRows.length" class="list-empty">这里还空着，换个条件试试。</div>
        </div>
      </section>

      <main class="d-detail">
        <div class="detail-in">
          <header class="detail-top">
            <span class="crumb">{{ pathMap[tab] }}</span>
            <span class="spacer"></span>
            <span class="compact-tools">
              <button class="icon-btn" aria-label="主题实验室" @click="themeOpen = true">
                <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
              </button>
              <button class="icon-btn" aria-label="布局编辑" @click="layoutOpen = true">
                <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/></svg>
              </button>
              <button class="icon-btn" aria-label="手机配对" @click="pairOpen = true">
                <svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>
              </button>
            </span>
            <button class="icon-btn" aria-label="命令面板" @click="commandOpen = true">
              <svg viewBox="0 0 24 24"><path d="M9 6a3 3 0 10-3 3h12a3 3 0 10-3-3v12a3 3 0 103-3H6a3 3 0 103 3z"/></svg>
            </button>
            <NotificationBell @toast="showToast" />
          </header>

          <Home
            v-if="tab === 'home' || tab === 'habits' || tab === 'more'"
            :user="user"
            :verification-enabled="verificationEnabled"
            :layout="layoutConfig"
            :workspace="workspaceConfig"
            @logout="logout"
          />
          <Tasks v-else-if="tab === 'tasks'" @toast="showToast" />
          <Notes v-else-if="tab === 'notes'" @toast="showToast" />
          <ReviewBoard v-else />
        </div>
      </main>
    </div>

    <nav class="mobile-tabs" aria-label="移动端导航">
      <button
        v-for="t in mobileTabs"
        :key="t"
        :aria-current="tab === t ? 'page' : undefined"
        @click="go(t)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect v-if="t === 'home'" x="3" y="3" width="7" height="7" rx="1"/><rect v-if="t === 'home'" x="14" y="3" width="7" height="7" rx="1"/><rect v-if="t === 'home'" x="3" y="14" width="7" height="7" rx="1"/><rect v-if="t === 'home'" x="14" y="14" width="7" height="7" rx="1"/>
          <template v-else-if="t === 'tasks'"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></template>
          <template v-else-if="t === 'notes'"><path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h8M8 17h5"/></template>
          <template v-else><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></template>
        </svg>
        {{ titleMap[t] }}
      </button>
    </nav>
    <button class="mobile-theme" aria-label="主题实验室" @click="themeOpen = true">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
    </button>

    <CommandPalette :open="commandOpen" @close="commandOpen = false" @navigate="navigate" />
    <Onboarding :open="onboardingOpen" :workspace-name="brandName" @close="onboardingOpen = false" />
    <QrPairing :open="pairOpen" @close="pairOpen = false" @toast="showToast" />
    <div v-if="themeOpen" class="theme-overlay" @click.self="themeOpen = false">
      <div class="theme-dialog" role="dialog" aria-label="主题实验室">
        <button class="link-close" aria-label="关闭主题实验室" @click="themeOpen = false">✕ 关闭</button>
        <ThemeLab :current="themeConfig" @toast="showToast" @saved="themeConfig = $event" />
      </div>
    </div>
    <div v-if="layoutOpen" class="theme-overlay" @click.self="layoutOpen = false">
      <LayoutEditor
        :open="layoutOpen"
        @toast="showToast"
        @preview="layoutConfig = $event"
        @close="layoutOpen = false"
      />
    </div>
    <WorkspaceSettings
      :open="workspaceOpen"
      :current="workspaceConfig"
      @toast="showToast"
      @saved="workspaceConfig = $event; applyDocumentTitle()"
      @close="workspaceOpen = false"
    />
  </template>

  <InstallGuide ref="installGuideRef" @toast="showToast" @availability="onInstallAvailability" />
  <div v-if="isOffline" class="offline-banner" data-testid="offline-banner" role="status">
    <strong>当前离线</strong>
    <span>你正在查看已缓存的页面，数据修改会在联网后自动同步。</span>
  </div>

  <div v-if="toastText" class="toast" role="status">{{ toastText }}</div>
</template>

<style scoped>
.auth-stage { min-height: calc(100dvh - 12px); display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 420px); align-items: center; gap: 48px; max-width: 960px; margin: 0 auto; padding: 40px 24px; }
.auth-intro { color: var(--text); }
.auth-intro .auth-mark { width: 44px; height: 44px; border-radius: var(--radius-2); background: var(--primary); color: #fff; display: grid; place-items: center; font-family: var(--serif); font-size: 20px; margin-bottom: 20px; }
.auth-intro h1 { font-size: 34px; line-height: 1.4; margin-bottom: 16px; }
.auth-intro h1 em { font-style: italic; color: var(--primary); }
.auth-intro p { color: var(--muted); max-width: 420px; }
.auth-intro ul { list-style: none; padding: 0; margin: 24px 0 0; color: var(--muted); font-size: 13px; }
.auth-intro li { padding: 6px 0 6px 18px; position: relative; }
.auth-intro li::before { content: ''; position: absolute; left: 0; top: 14px; width: 6px; height: 6px; border-radius: 2px; background: var(--primary); }
.auth-install { margin-top: 22px; min-height: 40px; padding: 9px 16px; font-size: 13px; color: var(--primary); background: var(--primary-soft); border: 1px solid var(--border); border-radius: var(--radius-2); cursor: pointer; }
.auth-install:hover { background: var(--primary); color: #fff; }
.auth-card { margin: 0; }
@media (max-width: 860px) { .auth-stage { grid-template-columns: 1fr; gap: 12px; padding: 24px 16px; } .auth-intro h1 { font-size: 25px; } .auth-intro ul { display: none; } .auth-intro p { margin-bottom: 0; } }

.d-shell { display: flex; height: calc(100dvh - 12px); overflow: hidden; background: var(--bg); }
.d-nav { width: 200px; flex: none; background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 18px 12px; overflow-y: auto; }
.brand { display: flex; align-items: center; gap: 9px; padding: 2px 6px 18px; font-weight: 700; font-size: 14px; }
.brand-mark { width: 28px; height: 28px; border-radius: var(--radius-2); background: var(--primary); color: #fff; display: grid; place-items: center; font-family: var(--serif); }
.nav-group, .nav-tags { display: flex; flex-direction: column; gap: 2px; }
.nav-sec { font-size: var(--text-xs); color: var(--muted); letter-spacing: .06em; padding: 12px 8px 6px; text-transform: uppercase; margin: 0; }
.nav-item, .tag-item { width: 100%; min-height: 0; text-align: left; display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--radius-2); background: transparent; color: var(--muted); font-size: 13px; }
.nav-item:hover, .tag-item:hover { background: var(--surface-2); color: var(--text); }
.nav-item.is-current { background: var(--primary-soft); color: var(--primary); font-weight: 600; }
.nav-ico { width: 17px; height: 17px; display: grid; place-items: center; flex: none; }
.nav-ico svg, .searchbar svg, .icon-btn svg, .mobile-theme svg, .mobile-tabs svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.nav-item .cnt { margin-left: auto; font-size: var(--text-xs); color: var(--muted); font-variant-numeric: tabular-nums; }
.tag-item { padding-left: 12px; }
.nav-foot { margin-top: auto; border-top: 1px solid var(--border); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.user-row { display: flex; align-items: center; gap: 8px; padding: 0 4px; }
.avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--primary-soft); color: var(--primary); display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; }
.user-meta { min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
.user-meta b { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.user-meta small { font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tool-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px; }
.tool { min-height: 30px; padding: 4px 6px; font-size: 11px; background: transparent; color: var(--muted); border: 1px solid var(--border); }
.tool:hover { color: var(--primary); border-color: var(--primary); }

.d-list { width: 340px; flex: none; border-right: 1px solid var(--border); background: var(--bg); display: flex; flex-direction: column; overflow: hidden; }
.list-hd { padding: 16px 16px 10px; border-bottom: 1px solid var(--border); }
.list-title-row { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 10px; }
.list-title-row h1 { font-size: 19px; margin: 0; }
.list-count { color: var(--muted); font-size: 12px; }
.searchbar { display: flex; align-items: center; gap: 7px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-2); padding: 6px 10px; color: var(--muted); }
.searchbar input { border: 0; background: none; outline: none; color: var(--text); width: 100%; font-size: 12px; min-height: 26px; padding: 0; }
.chips { display: flex; gap: 6px; padding: 10px 16px; overflow-x: auto; scrollbar-width: none; border-bottom: 1px solid var(--border); }
.chips::-webkit-scrollbar { display: none; }
.chip { flex: none; min-height: 0; padding: 4px 10px; font-size: 11px; border-radius: 999px; border: 1px solid var(--border); color: var(--muted); background: transparent; white-space: nowrap; }
.chip.on { background: var(--text); color: var(--bg); border-color: var(--text); }
.chip:hover { border-color: var(--primary); }
.list-scroll { flex: 1; overflow: auto; padding: 8px; }
.list-empty { text-align: center; color: var(--muted); font-size: 12px; padding: 32px 12px; }

.d-detail { flex: 1; min-width: 0; overflow: auto; background: var(--surface); }
.detail-in { max-width: 760px; margin: 0 auto; padding: 20px var(--d-5) 80px; }
.detail-top { display: flex; align-items: center; gap: 8px; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.crumb { font-size: 12px; color: var(--muted); }
.icon-btn { width: 30px; height: 30px; min-height: 0; padding: 0; border-radius: var(--radius-2); display: grid; place-items: center; color: var(--muted); background: transparent; }
.icon-btn:hover { background: var(--surface-2); color: var(--text); }
.compact-tools { display: none; align-items: center; gap: 4px; }

.toast { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); background: var(--text); color: var(--bg); border-radius: var(--radius-2); padding: 10px 20px; font-size: 13px; z-index: 99; box-shadow: var(--shadow-3); }
.theme-overlay { position: fixed; inset: 0; background: var(--overlay); z-index: 85; display: flex; align-items: flex-start; justify-content: center; padding: 20px 12px; overflow-y: auto; }
.theme-dialog { position: relative; width: min(760px, 100%); }
.link-close { position: absolute; right: 30px; top: 26px; z-index: 2; min-height: 0; padding: 4px 8px; background: transparent; color: var(--muted); font-size: 12px; }
.mobile-tabs, .mobile-theme { display: none; }

@media (max-width: 1100px) {
  .d-nav { width: 64px; padding: 16px 8px; }
  .brand { justify-content: center; padding-left: 0; padding-right: 0; }
  .brand-name, .label, .nav-sec, .cnt, .user-meta, .tool-grid, .nav-foot .bell-wrap { display: none; }
  .nav-item, .tag-item { justify-content: center; padding: 10px; }
  .user-row { justify-content: center; padding: 0; }
  .d-list { width: 300px; }
  .detail-in { padding-left: var(--d-4); padding-right: var(--d-4); }
  .compact-tools { display: flex; }
}
@media (max-width: 768px) {
  .d-shell { display: block; height: auto; overflow: visible; }
  .d-nav, .d-list { display: none; }
  .d-detail { overflow: visible; }
  .detail-in { padding: 16px 12px 92px; }
  .mobile-tabs { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; background: color-mix(in srgb, var(--surface) 95%, transparent); backdrop-filter: blur(12px); border-top: 1px solid var(--border); padding-bottom: env(safe-area-inset-bottom); }
  .mobile-tabs button { flex: 1; min-height: 54px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; font-size: 10px; color: var(--muted); background: transparent; border-radius: 0; }
  .mobile-tabs button[aria-current='page'] { color: var(--primary); }
  .mobile-theme { display: grid; place-items: center; position: fixed; right: 14px; top: 14px; z-index: 49; width: 38px; height: 38px; border-radius: 50%; background: var(--surface-float); border: 1px solid var(--border); color: var(--muted); box-shadow: var(--shadow-2); min-height: 0; padding: 0; }
  .mobile-tabs svg { width: 18px; height: 18px; }
}
@media (max-width: 375px) { .detail-in { padding-left: 10px; padding-right: 10px; } }
@media (prefers-reduced-motion: reduce) { .tool, .nav-item { transition: none; } }
.lan-banner { position: sticky; top: 0; z-index: 90; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; padding: 8px 16px; background: color-mix(in srgb, var(--warn) 16%, var(--surface)); border-bottom: 1px solid color-mix(in srgb, var(--warn) 36%, transparent); color: var(--text); font-size: 12px; line-height: 1.5; }
.lan-banner strong { color: var(--warn); font-weight: 700; }
@media (max-width: 768px) { .lan-banner { padding: 6px 12px; } }
.pair-landing { position: sticky; top: 0; z-index: 91; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; padding: 8px 16px; background: var(--primary-soft); border-bottom: 1px solid var(--primary); color: var(--text); font-size: 12px; line-height: 1.5; }
.pair-landing strong { color: var(--primary); font-weight: 700; }
.pair-landing.warn { background: color-mix(in srgb, var(--warn) 16%, var(--surface)); border-bottom-color: var(--warn); }
.pair-landing.warn strong { color: var(--warn); }
@media (max-width: 768px) { .pair-landing { padding: 6px 12px; } }
.offline-banner { position: sticky; top: 0; z-index: 92; display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; padding: 8px 16px; background: color-mix(in srgb, var(--muted) 16%, var(--surface)); border-bottom: 1px solid var(--border); color: var(--text); font-size: 12px; line-height: 1.5; }
.offline-banner strong { color: var(--muted); font-weight: 700; }
@media (max-width: 768px) { .offline-banner { padding: 6px 12px; } }
</style>
