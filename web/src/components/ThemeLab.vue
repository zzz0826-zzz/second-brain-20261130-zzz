<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '../api';
import { applyTheme, DEFAULT_THEME, type ThemeConfig, type ThemePreset } from '../services/theme';

const emit = defineEmits<{
  (e: 'toast', text: string): void;
  (e: 'saved', theme: ThemeConfig): void;
}>();

const props = defineProps<{ current: ThemeConfig }>();

const draft = ref<ThemeConfig>({ ...props.current });
const presets = ref<ThemePreset[]>([]);
const saving = ref(false);

const colorFields: Array<{ key: 'primary' | 'accent' | 'bg'; label: string }> = [
  { key: 'primary', label: '主色' },
  { key: 'accent', label: '强调色' },
  { key: 'bg', label: '背景色' },
];
const rangeFields: Array<{
  key: 'radius' | 'shadow' | 'saturation' | 'fontSize';
  label: string; min: number; max: number; step: number; unit: string;
}> = [
  { key: 'radius', label: '圆角', min: 0, max: 24, step: 1, unit: 'px' },
  { key: 'shadow', label: '阴影', min: 0, max: 3, step: 1, unit: '级' },
  { key: 'saturation', label: '饱和度', min: 50, max: 150, step: 5, unit: '%' },
  { key: 'fontSize', label: '字号', min: 90, max: 130, step: 5, unit: '%' },
];

const modeLabel = computed(() => ({
  light: '固定浅色', dark: '固定深色', system: '跟随系统', time: '按时段自动（19:00–07:00 深色）',
}[draft.value.mode]));

function preview() {
  applyTheme(draft.value);
}

function reset() {
  draft.value = { ...DEFAULT_THEME, preset: 'aurora' };
  preview();
}

function choose(p: ThemePreset) {
  draft.value = { ...p.theme };
  preview();
}

async function loadPresets() {
  try {
    const res = await api<{ items: ThemePreset[] }>('/theme/presets');
    presets.value = res.items;
  } catch {
    presets.value = [];
  }
}

async function save() {
  saving.value = true;
  try {
    const clientOpId = `theme-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    await api('/theme', { method: 'PUT', body: JSON.stringify({ clientOpId, theme: draft.value }) });
    emit('saved', { ...draft.value });
    emit('toast', '主题已应用并同步到其他设备');
  } catch (e) {
    emit('toast', e instanceof Error ? `保存失败：${e.message}` : '保存失败');
  } finally {
    saving.value = false;
  }
}

async function exportConfig() {
  try {
    const res = await api<Record<string, unknown>>('/theme/export');
    const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `theme-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    emit('toast', '配置已导出');
  } catch {
    emit('toast', '导出失败');
  }
}

function importConfig(file: File) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const cfg = parsed.theme as ThemeConfig;
      if (!cfg || typeof cfg.primary !== 'string' || typeof cfg.mode !== 'string') {
        throw new Error('格式不正确');
      }
      draft.value = { ...DEFAULT_THEME, ...cfg };
      preview();
      emit('toast', '已载入配置，点「应用并保存」生效');
    } catch {
      emit('toast', '导入失败：文件不是有效的主题配置');
    }
  };
  reader.readAsText(file);
}

onMounted(loadPresets);
</script>

<template>
  <section class="card theme-lab">
    <div class="row">
      <h2>主题实验室</h2>
      <span class="spacer"></span>
      <span class="badge">实时预览 · 存服务端</span>
    </div>
    <p><small>选一套预设或自定义参数，改动立即在本页预览；点「应用并保存」同步到所有设备。</small></p>

    <div class="preset-grid">
      <button
        v-for="p in presets"
        :key="p.id"
        type="button"
        class="preset"
        :class="{ active: draft.preset === p.id }"
        :data-preset="p.id"
        @click="choose(p)"
      >
        <span class="swatch" :style="{ background: p.theme.primary }"></span>
        <span>{{ p.emoji }} {{ p.name }}</span>
      </button>
      <div v-if="!presets.length"><small>预设加载失败，可直接使用下方自定义。</small></div>
    </div>

    <div class="controls">
      <div v-for="field in colorFields" :key="field.key" class="control">
        <label :for="`color-${field.key}`">{{ field.label }}</label>
        <div class="row">
          <input
            :id="`color-${field.key}`"
            type="color"
            :value="draft[field.key]"
            @input="draft[field.key] = ($event.target as HTMLInputElement).value; preview()"
          />
          <code>{{ draft[field.key] }}</code>
        </div>
      </div>

      <div v-for="field in rangeFields" :key="field.key" class="control">
        <label :for="`range-${field.key}`">
          {{ field.label }} · {{ draft[field.key] }}{{ field.unit }}
        </label>
        <input
          :id="`range-${field.key}`"
          type="range"
          :min="field.min" :max="field.max" :step="field.step"
          :value="draft[field.key]"
          @input="draft[field.key] = Number(($event.target as HTMLInputElement).value); preview()"
        />
      </div>

      <div class="control">
        <label for="sel-bg">背景样式</label>
        <select id="sel-bg" v-model="draft.bgStyle" @change="preview">
          <option value="solid">纯色</option>
          <option value="gradient">渐变</option>
          <option value="grid">网格</option>
        </select>
      </div>
      <div class="control">
        <label for="sel-font">字体族</label>
        <select id="sel-font" v-model="draft.fontFamily" @change="preview">
          <option value="system">系统</option>
          <option value="sans">无衬线</option>
          <option value="serif">衬线</option>
          <option value="mono">等宽</option>
        </select>
      </div>
      <div class="control">
        <label for="sel-density">密度</label>
        <select id="sel-density" v-model="draft.density" @change="preview">
          <option value="compact">紧凑</option>
          <option value="cozy">舒适</option>
          <option value="spacious">宽松</option>
        </select>
      </div>
      <div class="control">
        <label for="sel-mode">明暗模式</label>
        <select id="sel-mode" v-model="draft.mode" @change="preview">
          <option value="light">固定浅色</option>
          <option value="dark">固定深色</option>
          <option value="system">跟随系统</option>
          <option value="time">按时段自动</option>
        </select>
        <small>{{ modeLabel }}</small>
      </div>
      <div class="control control-line">
        <label for="range-line">行高 · {{ draft.lineHeight.toFixed(2) }}</label>
        <input
          id="range-line" type="range" min="1.2" max="2" step="0.05"
          :value="draft.lineHeight"
          @input="draft.lineHeight = Number(($event.target as HTMLInputElement).value); preview()"
        />
      </div>
    </div>

    <div class="toggles">
      <label class="toggle"><input type="checkbox" v-model="draft.motion" @change="preview" /> 开启动效</label>
      <label class="toggle"><input type="checkbox" v-model="draft.highContrast" @change="preview" /> 高对比模式</label>
    </div>

    <div class="row" style="margin-top: 18px">
      <button :disabled="saving" @click="save">{{ saving ? '保存中…' : '应用并保存' }}</button>
      <button class="secondary" @click="reset">恢复默认</button>
      <span class="spacer"></span>
      <button class="secondary" @click="exportConfig">导出配置</button>
      <label class="import-label">
        导入配置
        <input type="file" accept="application/json,.json" @change="importConfig(($event.target as HTMLInputElement).files?.[0]!)" />
      </label>
    </div>
  </section>
</template>

<style scoped>
.theme-lab .preset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin: 14px 0 18px; }
.preset { display: flex; align-items: center; gap: 8px; min-height: 48px; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font-size: 13px; }
.preset.active { border-color: var(--primary); box-shadow: 0 0 0 2px var(--primary); }
.swatch { width: 20px; height: 20px; border-radius: 6px; flex: none; }
.controls { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px 18px; }
.control label { margin-top: 0; }
.control input[type='color'] { width: 56px; min-height: 40px; padding: 2px; cursor: pointer; }
.control input[type='range'] { width: 100%; min-height: 28px; padding: 0; accent-color: var(--primary); }
.control code { font-size: 12px; color: var(--muted); }
.control select { width: 100%; min-height: 44px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-2); background: var(--surface); color: var(--text); font: inherit; }
.toggles { display: flex; gap: 20px; flex-wrap: wrap; margin-top: 16px; }
.toggle { display: flex; align-items: center; gap: 6px; color: var(--text); }
.toggle input { width: auto; min-height: 0; }
.import-label { display: inline-flex; align-items: center; min-height: 44px; padding: 10px 18px; border: 1px solid var(--border); border-radius: var(--radius-2); color: var(--primary); font-size: 13px; cursor: pointer; }
.import-label input { display: none; }
</style>
