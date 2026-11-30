export interface ThemeConfig {
  preset: string;
  primary: string;
  accent: string;
  bg: string;
  bgStyle: 'solid' | 'gradient' | 'grid';
  radius: number;
  shadow: number;
  saturation: number;
  fontFamily: 'sans' | 'serif' | 'mono' | 'system';
  fontSize: number;
  lineHeight: number;
  density: 'compact' | 'cozy' | 'spacious';
  mode: 'light' | 'dark' | 'system' | 'time';
  motion: boolean;
  highContrast: boolean;
}

export interface ThemePreset {
  id: string;
  name: string;
  emoji: string;
  theme: ThemeConfig;
}

/** D 版默认主题：中性冷灰背景 + 低饱和黛青主色 + 雾蓝辅助色。 */
export const DEFAULT_THEME: ThemeConfig = {
  preset: 'aurora',
  primary: '#3f6e6a',
  accent: '#5c7a99',
  bg: '#f4f6f7',
  bgStyle: 'solid',
  radius: 14,
  shadow: 2,
  saturation: 100,
  fontFamily: 'system',
  fontSize: 100,
  lineHeight: 1.72,
  density: 'cozy',
  mode: 'light',
  motion: true,
  highContrast: false,
};

const FONT_STACKS: Record<ThemeConfig['fontFamily'], string> = {
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif',
  sans: '"Helvetica Neue", Arial, "Microsoft YaHei", sans-serif',
  serif: 'Georgia, "Songti SC", "SimSun", serif',
  mono: '"SF Mono", "Cascadia Code", Consolas, "Courier New", monospace',
};

const SHADOWS = [
  'none',
  '0 1px 2px rgba(0,0,0,.05)',
  '0 1px 2px rgba(0,0,0,.05), 0 8px 24px rgba(0,0,0,.05)',
  '0 2px 6px rgba(0,0,0,.08), 0 16px 40px rgba(0,0,0,.12)',
];

/** 由 hex 生成深色派生色（背景变暗、文字变亮），避免服务端多存一套派生字段。 */
function shade(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(((n >> 16) & 255) + amount);
  const g = clamp(((n >> 8) & 255) + amount);
  const b = clamp((n & 255) + amount);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

function isDarkNow(date = new Date()): boolean {
  const hour = date.getHours();
  return hour < 7 || hour >= 19;
}

/** 解析明暗模式：system 跟随系统，time 按时段（19:00-07:00 深色），固定模式直接返回。 */
export function resolvedDark(cfg: ThemeConfig): boolean {
  if (cfg.mode === 'dark') return true;
  if (cfg.mode === 'light') return false;
  if (cfg.mode === 'time') return isDarkNow();
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

/** 把主题写入 CSS 变量；桌面与手机共用同一套 token，实现跨设备一致。 */
export function applyTheme(cfg: ThemeConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const dark = resolvedDark(cfg);
  const densityFont = cfg.density === 'compact' ? 0.94 : cfg.density === 'spacious' ? 1.06 : 1;
  const spacing = cfg.density === 'compact' ? 0.85 : cfg.density === 'spacious' ? 1.15 : 1;

  root.style.setProperty('--primary', cfg.primary);
  root.style.setProperty('--accent', cfg.accent);
  root.style.setProperty('--primary-soft', `color-mix(in srgb, ${cfg.primary} 14%, ${dark ? '#263b3a' : '#eaf1f0'})`);
  root.style.setProperty('--radius', `${cfg.radius}px`);
  root.style.setProperty('--shadow', SHADOWS[Math.max(0, Math.min(3, cfg.shadow))]);
  root.style.setProperty('--font-scale', String((cfg.fontSize / 100) * densityFont));
  root.style.setProperty('--line-height', String(cfg.lineHeight));
  root.style.setProperty('--spacing', String(spacing));
  root.style.setProperty('--font-family', FONT_STACKS[cfg.fontFamily]);
  root.style.setProperty('--motion', cfg.motion ? '1' : '0');
  root.style.setProperty('--contrast', cfg.highContrast ? '1' : '0');

  const bg = dark ? shade(cfg.bg, -34) : cfg.bg;
  const surface = dark ? shade(bg, 16) : '#ffffff';
  const text = dark ? '#e6ebed' : '#25333a';
  const muted = dark ? '#9baab2' : '#6e7e86';
  const border = dark ? '#333e45' : '#e0e7ea';

  root.style.setProperty('--bg', bg);
  root.style.setProperty('--surface', surface);
  root.style.setProperty('--surface-float', dark ? '#2a333a' : '#ffffff');
  root.style.setProperty('--surface-2', dark ? '#252e35' : '#edf1f3');
  root.style.setProperty('--border-strong', dark ? '#46545c' : '#c8d4d9');
  root.style.setProperty('--text', text);
  root.style.setProperty('--muted', muted);
  root.style.setProperty('--border', border);
  root.style.setProperty('--danger', dark ? '#d9847b' : '#c2645c');
  root.style.setProperty('--ok', dark ? '#79a98a' : '#4e7c5a');
  root.style.setProperty('--warn', dark ? '#c9a96b' : '#b4864a');

  if (cfg.bgStyle === 'gradient') {
    root.style.setProperty('--bg-image', `linear-gradient(135deg, ${bg} 0%, ${shade(cfg.primary, dark ? -60 : 205)} 100%)`);
  } else if (cfg.bgStyle === 'grid') {
    root.style.setProperty('--bg-image', `linear-gradient(${border} 1px, transparent 1px), linear-gradient(90deg, ${border} 1px, transparent 1px)`);
    root.style.setProperty('--bg-size', '24px 24px');
  } else {
    root.style.removeProperty('--bg-image');
    root.style.removeProperty('--bg-size');
  }

  // PWA 状态栏颜色跟随当前主题
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', dark ? shade(bg, -10) : cfg.primary);

  root.dataset.theme = cfg.preset;
  root.dataset.dark = dark ? '1' : '0';
}
