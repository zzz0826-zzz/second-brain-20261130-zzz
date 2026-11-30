<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { api } from '../api';
import { renderQrToCanvas } from '../services/qrcode';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'toast', text: string): void }>();

type Mode = 'once' | 'plain';
interface Device {
  id: string;
  device: string | null;
  pairedDevice: string | null;
  pairedAt: string | null;
  used: boolean;
}

const mode = ref<Mode>('once');
const link = ref('');
const expiresAt = ref('');
const failed = ref(false);
const copied = ref(false);
const canvas = ref<HTMLCanvasElement | null>(null);
const loading = ref(false);
const devices = ref<Device[]>([]);

function setLink(next: string) {
  link.value = next;
  failed.value = false;
  copied.value = false;
  void nextTick(() => {
    try {
      if (!canvas.value) throw new Error('画布未就绪');
      renderQrToCanvas(next, canvas.value);
    } catch (err) {
      console.warn('二维码生成失败，已降级为可复制链接', err);
      failed.value = true;
    }
  });
}

async function loadDevices() {
  try {
    const res = await api<{ items: Device[] }>('/pair/devices');
    devices.value = res.items;
  } catch {
    devices.value = [];
  }
}

async function generate() {
  loading.value = true;
  try {
    const res = await api<{ url: string; expiresAt: string }>('/pair/token', {
      method: 'POST',
      body: JSON.stringify({ device: navigator.userAgent.slice(0, 120) }),
    });
    expiresAt.value = res.expiresAt;
    setLink(res.url);
  } catch (e) {
    setLink(`${window.location.origin}/`);
    emit('toast', e instanceof Error ? e.message : '生成配对链接失败');
  } finally {
    loading.value = false;
  }
}

async function switchMode(next: Mode) {
  mode.value = next;
  if (next === 'plain') setLink(`${window.location.origin}/`);
  else await generate();
}

watch(() => props.open, async (open) => {
  if (!open) return;
  mode.value = 'once';
  await Promise.all([generate(), loadDevices()]);
}, { immediate: true });

async function copy() {
  try {
    await navigator.clipboard.writeText(link.value);
  } catch {
    const input = document.createElement('input');
    input.value = link.value;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
  }
  copied.value = true;
  emit('toast', '链接已复制');
  window.setTimeout(() => { copied.value = false; }, 2000);
}

async function revoke(id: string) {
  try {
    await api(`/pair/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
    devices.value = devices.value.filter((d) => d.id !== id);
    emit('toast', '已撤销该配对设备');
  } catch (e) {
    emit('toast', e instanceof Error ? e.message : '撤销失败');
  }
}

function expiryText() {
  if (!expiresAt.value) return '';
  const diff = new Date(expiresAt.value).getTime() - Date.now();
  return diff > 0 ? `${Math.ceil(diff / 60000)} 分钟后失效` : '已过期';
}
</script>

<template>
  <div v-if="open" class="overlay" data-testid="pair-panel" role="dialog" aria-label="手机配对" @click.self="emit('close')">
    <div class="panel">
      <button class="link-close" aria-label="关闭手机配对" @click="emit('close')">✕ 关闭</button>
      <h2>手机配对</h2>

      <div class="seg" role="tablist" aria-label="配对模式">
        <button role="tab" :aria-selected="mode === 'once'" :class="{ on: mode === 'once' }" data-testid="pair-mode-once" @click="switchMode('once')">一次性配对</button>
        <button role="tab" :aria-selected="mode === 'plain'" :class="{ on: mode === 'plain' }" data-testid="pair-mode-plain" @click="switchMode('plain')">纯地址</button>
      </div>

      <p v-if="mode === 'once'" class="muted">
        一次性链接 <b>10 分钟内有效、用后即失效</b>，手机扫码后登录/注册会自动与本账号建立配对标记。
        <strong>配对不等于登录态</strong>，手机仍需用自己的账号登录，数据始终按账号隔离。
      </p>
      <p v-else class="muted">
        纯地址二维码只打开部署地址，<b>不含一次性 token</b>。适合已经在用同一账号登录的人扫码打开。
      </p>

      <div v-if="!failed" class="qr-wrap">
        <canvas ref="canvas" data-testid="pair-canvas" aria-label="配对二维码"></canvas>
      </div>
      <div v-else class="notice">二维码生成失败，请直接复制下方链接在手机打开。</div>

      <div class="link-row">
        <a data-testid="pair-link" :href="link" target="_blank" rel="noopener noreferrer">{{ link }}</a>
        <button class="secondary" data-testid="pair-copy" @click="copy">{{ copied ? '已复制' : '复制链接' }}</button>
      </div>
      <div class="link-foot">
        <span v-if="mode === 'once' && !loading" class="expiry" data-testid="pair-expiry">{{ expiryText() }}</span>
        <button v-if="mode === 'once'" class="link-btn" data-testid="pair-refresh" :disabled="loading" @click="generate">{{ loading ? '生成中…' : '换一个链接' }}</button>
      </div>

      <div class="devices" v-if="devices.length">
        <p class="muted dev-title">已配对设备（{{ devices.length }}）</p>
        <div v-for="d in devices" :key="d.id" class="dev-row">
          <span class="dev-name">{{ d.pairedDevice || d.device || '未命名设备' }}</span>
          <span class="dev-time">{{ d.pairedAt ? new Date(d.pairedAt).toLocaleString() : '' }}</span>
          <button class="link-btn danger" :data-testid="`pair-revoke-${d.id}`" @click="revoke(d.id)">撤销</button>
        </div>
      </div>
      <p class="muted hint">配对只标记「来自同一台设备配」，不影响任何设备已登录的会话；撤销也只清除标记。</p>
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: var(--overlay); z-index: 86; display: flex; align-items: center; justify-content: center; padding: 16px; }
.panel { position: relative; width: min(460px, 100%); max-height: calc(100dvh - 32px); overflow-y: auto; background: var(--surface); border-radius: var(--radius); box-shadow: var(--shadow); padding: 22px; }
.link-close { position: absolute; right: 16px; top: 14px; min-height: 0; padding: 4px 8px; background: transparent; color: var(--muted); font-size: 12px; }
h2 { font-size: 18px; margin: 0 0 12px; }
.muted { color: var(--muted); font-size: 13px; line-height: 1.6; }
.muted b { color: var(--text); }
.seg { display: flex; gap: 6px; margin-bottom: 14px; }
.seg button { flex: 1; min-height: 34px; padding: 6px 10px; font-size: 12px; background: transparent; color: var(--muted); border: 1px solid var(--border); border-radius: var(--radius-2); }
.seg button.on { background: var(--primary-soft); color: var(--primary); border-color: var(--primary); font-weight: 600; }
.qr-wrap { display: flex; justify-content: center; padding: 14px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-2); margin: 16px 0; }
canvas { width: min(240px, 100%); height: auto; image-rendering: pixelated; }
.notice { padding: 12px; background: var(--warn-soft, var(--surface-2)); border-radius: var(--radius-2); font-size: 13px; margin: 16px 0; }
.link-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; word-break: break-all; }
.link-row a { flex: 1; min-width: 160px; font-size: 12px; }
.link-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
.expiry { font-size: 12px; color: var(--warn); }
.link-btn { min-height: 0; padding: 4px 10px; font-size: 12px; background: transparent; color: var(--primary); border: 1px solid var(--border); border-radius: var(--radius-2); }
.link-btn.danger { color: var(--danger); }
.devices { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; }
.dev-title { margin: 0 0 8px; }
.dev-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 12px; }
.dev-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dev-time { color: var(--muted); font-size: 11px; }
.hint { margin-top: 12px; }
</style>
