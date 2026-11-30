import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { preferences } from '../db/schema';
import * as sync from './sync';

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, '颜色必须为 #RRGGBB');

/** 主题配置契约：所有字段强校验，拒绝任意 CSS 注入（背景样式用枚举，颜色限定 hex）。 */
export const ThemeSchema = z.object({
  preset: z.string().trim().min(1).max(40),
  primary: Hex,
  accent: Hex,
  bg: Hex,
  bgStyle: z.enum(['solid', 'gradient', 'grid']),
  radius: z.number().int().min(0).max(24),
  shadow: z.number().int().min(0).max(3),
  saturation: z.number().int().min(50).max(150),
  fontFamily: z.enum(['sans', 'serif', 'mono', 'system']),
  fontSize: z.number().int().min(90).max(130),
  lineHeight: z.number().min(1.2).max(2),
  density: z.enum(['compact', 'cozy', 'spacious']),
  mode: z.enum(['light', 'dark', 'system', 'time']),
  motion: z.boolean(),
  highContrast: z.boolean(),
}).strict();

export type ThemeConfig = z.infer<typeof ThemeSchema>;

/** D 版默认主题：中性冷灰背景 + 低饱和黛青主色 + 雾蓝辅助色。 */
const FALLBACK: ThemeConfig = {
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

function preset(id: string, overrides: Partial<ThemeConfig> = {}): ThemeConfig {
  return { ...FALLBACK, preset: id, ...overrides };
}

export interface ThemePreset {
  id: string;
  name: string;
  emoji: string;
  theme: ThemeConfig;
}

/** 6 套预设（契约目标四.1）：亮色默认 / 深色 / 墨绿米白 / 深蓝铜金 / 黑白极简 / 柔和莫兰迪。 */
export const PRESETS: ThemePreset[] = [
  { id: 'aurora', name: '亮色默认', emoji: '☀️', theme: preset('aurora') },
  {
    id: 'midnight', name: '深色', emoji: '🌙',
    theme: preset('midnight', {
      primary: '#8b7cf6', accent: '#e0b356', bg: '#14161d', bgStyle: 'solid',
      radius: 14, shadow: 3, mode: 'dark', highContrast: false,
    }),
  },
  {
    id: 'forest', name: '墨绿米白', emoji: '🌿',
    theme: preset('forest', {
      primary: '#2f6b4f', accent: '#9a7b45', bg: '#f1f4ee', bgStyle: 'grid',
      radius: 10, shadow: 1, fontFamily: 'serif',
    }),
  },
  {
    id: 'royal', name: '深蓝铜金', emoji: '👑',
    theme: preset('royal', {
      primary: '#3b6fc4', accent: '#b98a3e', bg: '#141c2e', bgStyle: 'gradient',
      radius: 16, shadow: 3, mode: 'dark', saturation: 110,
    }),
  },
  {
    id: 'mono', name: '黑白极简', emoji: '◼️',
    theme: preset('mono', {
      primary: '#1a1a1a', accent: '#5b5b5b', bg: '#ffffff', bgStyle: 'solid',
      radius: 4, shadow: 0, saturation: 60, fontFamily: 'mono', highContrast: true,
    }),
  },
  {
    id: 'morandi', name: '柔和莫兰迪', emoji: '🌸',
    theme: preset('morandi', {
      primary: '#8a7f76', accent: '#b08d82', bg: '#edeae5', bgStyle: 'solid',
      radius: 18, shadow: 1, saturation: 80, lineHeight: 1.75, density: 'spacious',
    }),
  },
];

export const DEFAULT_THEME: ThemeConfig = { ...FALLBACK };

/** 读取用户偏好 JSON 对象（theme / layout 等共用一份 preferences.data）。 */
export function readPref(db: AppDb, userId: string): Record<string, unknown> {
  const row = db.select().from(preferences).where(eq(preferences.userId, userId)).get();
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.data);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** 读取用户主题；损坏或非法配置退回默认值，不让脏数据白屏。 */
export function readTheme(db: AppDb, userId: string): ThemeConfig {
  const raw = readPref(db, userId).theme;
  if (!raw) return { ...DEFAULT_THEME };
  const parsed = ThemeSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ...DEFAULT_THEME };
}

/**
 * 写入主题：合并进 preferences.data.theme，仍走 preference 同步实体。
 * base 取服务端当前行，避免多端写入误判为冲突（主题是整块配置，最后写入胜出）。
 */
export function writeTheme(
  db: AppDb,
  userId: string,
  cfg: ThemeConfig,
  clientOpId: string
): { theme: ThemeConfig; result: sync.WriteResult } {
  const row = db.select().from(preferences).where(eq(preferences.userId, userId)).get();
  const data = { ...readPref(db, userId), theme: cfg };
  const fields = { data: JSON.stringify(data), scope: 'sync' };
  const result = row
    ? sync.writeEntity(db, userId, {
        entity: 'preference', op: 'update', id: row.id, clientOpId,
        base: { updatedAt: row.updatedAt, values: { data: row.data, scope: row.scope } },
        fields,
      })
    : sync.writeEntity(db, userId, {
        entity: 'preference', op: 'create', clientOpId, fields,
      });
  return { theme: cfg, result };
}

export function exportTheme(cfg: ThemeConfig) {
  return { version: 1, kind: 'theme', exportedAt: new Date().toISOString(), theme: cfg };
}
