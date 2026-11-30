<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const emit = defineEmits<{
  (e: 'toast', text: string): void;
  (e: 'availability', available: boolean): void;
}>();

const DISMISS_KEY = 'wb_install_dismiss_v1';
const DISMISS_DAYS = 7;

type Platform = 'android' | 'ios' | 'desktop' | 'manual' | 'none';
const platform = ref<Platform>('none');
const visible = ref(false);
const ready = ref(false);
let promptEvent: InstallPromptEvent | null = null;

function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIOS(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}

function dismissedRecently(): boolean {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < DISMISS_DAYS * 24 * 3600 * 1000;
  } catch {
    return false;
  }
}

function showFor(plat: Platform) {
  if (isStandalone() || dismissedRecently() || !ready.value) return;
  platform.value = plat;
  visible.value = true;
  emit('availability', plat !== 'none');
}

function onBeforeInstallPrompt(e: Event) {
  e.preventDefault();
  promptEvent = e as InstallPromptEvent;
  // Android / 桌面：有原生安装能力
  showFor(isAndroid() ? 'android' : 'desktop');
}

function onAppInstalled() {
  visible.value = false;
  platform.value = 'none';
  promptEvent = null;
  emit('availability', false);
  emit('toast', '安装成功，已从主屏幕/桌面打开');
}

function dismiss() {
  visible.value = false;
  emit('availability', false);
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* 忽略存储限制 */ }
}

async function install() {
  if (!promptEvent) return;
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  promptEvent = null;
  visible.value = false;
  emit('availability', false);
  if (choice.outcome === 'accepted') emit('toast', '正在安装到设备…');
}

/**
 * 手动打开安装引导：供「更多 → 安装到主屏幕」等常驻入口调用。
 * 不依赖 beforeinstallprompt 是否触发——移动端浏览器常常不弹原生事件，
 * 此时也要让用户看到明确的安装方式（iOS 走分享菜单，Android 走浏览器菜单）。
 */
function open(): void {
  if (isStandalone()) {
    emit('toast', '已经是安装模式，无需重复安装');
    return;
  }
  emit('availability', true);
  if (promptEvent) {
    platform.value = isAndroid() ? 'android' : 'desktop';
    visible.value = true;
    return;
  }
  if (isIOS()) {
    platform.value = 'ios';
    visible.value = true;
    return;
  }
  // 无原生安装事件：显示浏览器菜单的通用指引
  platform.value = 'manual';
  visible.value = true;
}

const title = computed(() => {
  if (platform.value === 'android' || platform.value === 'manual') return '安装到主屏幕';
  if (platform.value === 'ios') return '添加到主屏幕';
  if (platform.value === 'desktop') return '安装到桌面';
  return '';
});

onMounted(() => {
  ready.value = true;
  if (isStandalone() || dismissedRecently()) return;
  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);
  // iOS Safari 不触发 beforeinstallprompt：直接显示图文步骤（仅在非 standalone）
  if (isIOS()) showFor('ios');
});

onUnmounted(() => {
  window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.removeEventListener('appinstalled', onAppInstalled);
});

defineExpose({ install, open });
</script>

<template>
  <div v-if="visible" class="install-guide" data-testid="install-guide" role="status">
    <div class="ig-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 18h.01"/></svg>
    </div>
    <div class="ig-body">
      <strong>{{ title }}</strong>
      <template v-if="platform === 'ios'">
        <p>本设备浏览器不支持一键安装。请点击底部中间的<strong>分享按钮</strong>，在菜单中选择<strong>「添加到主屏幕」</strong>。</p>
        <div class="ig-figure" aria-label="iOS 分享按钮位置示意图">
          <svg viewBox="0 0 220 76" role="img">
            <rect x="70" y="4" width="80" height="68" rx="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
            <rect x="78" y="14" width="64" height="44" rx="3" fill="none" stroke="currentColor" stroke-width="1.2"/>
            <circle cx="110" cy="64" r="3" fill="currentColor"/>
            <g stroke="currentColor" stroke-width="1.6" fill="none">
              <path d="M110 30v-9M106 24l4-4 4 4"/>
              <path d="M103 25h-2a2 2 0 00-2 2v11a2 2 0 002 2h14a2 2 0 002-2V27a2 2 0 00-2-2h-2"/>
            </g>
            <circle cx="110" cy="24" r="11" fill="none" stroke="var(--primary)" stroke-width="1.4" stroke-dasharray="3 2"/>
            <text x="160" y="27" font-size="10" fill="currentColor">点这里</text>
            <path d="M138 24l-14 0" stroke="var(--primary)" stroke-width="1.2"/>
          </svg>
        </div>
      </template>
      <template v-else-if="platform === 'manual'">
        <p>浏览器未弹出安装提示，请手动操作：点右下角/右上角的<strong>菜单按钮（⋮）</strong>，选择<strong>「安装应用」</strong>或<strong>「添加到主屏幕」</strong>。</p>
      </template>
      <p v-else-if="platform === 'android'">点击安装，把工作台加到手机主屏幕，像 App 一样全屏使用。</p>
      <p v-else>点击安装，把工作台固定到桌面，打开更方便。</p>
      <div class="ig-actions">
        <button v-if="platform === 'android' || platform === 'desktop'" class="ig-primary" data-testid="install-accept" @click="install">立即安装</button>
        <button class="ig-close" data-testid="install-dismiss" @click="dismiss">{{ platform === 'ios' || platform === 'manual' ? '知道了' : '暂不安装' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.install-guide { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 88; width: min(440px, calc(100% - 24px)); display: flex; gap: 12px; padding: 14px 16px; background: var(--surface-float); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow-3); }
.ig-icon { width: 36px; height: 36px; flex: none; display: grid; place-items: center; background: var(--primary-soft); color: var(--primary); border-radius: var(--radius-2); }
.ig-icon svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.ig-body { flex: 1; min-width: 0; }
.ig-body strong { display: block; font-size: 13px; color: var(--text); margin-bottom: 4px; }
.ig-body p { font-size: 12px; color: var(--muted); line-height: 1.55; margin: 0 0 8px; }
.ig-body p strong { display: inline; font-size: 12px; }
.ig-figure { margin: 6px 0 10px; color: var(--muted); }
.ig-figure svg { width: 100%; max-width: 220px; height: auto; }
.ig-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ig-primary { min-height: 32px; padding: 6px 14px; font-size: 12px; background: var(--primary); color: #fff; border-radius: var(--radius-2); }
.ig-close { min-height: 32px; padding: 6px 10px; font-size: 12px; background: transparent; color: var(--muted); border: 1px solid var(--border); border-radius: var(--radius-2); }
@media (max-width: 768px) { .install-guide { bottom: calc(64px + env(safe-area-inset-bottom)); } }
</style>
