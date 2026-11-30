import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { preferences } from '../db/schema';
import * as sync from './sync';
import { readPref } from './theme';

/** 首页可排序模块白名单；顺序即默认顺序，前端拖拽只能在这 8 个 id 内排列。 */
export const HOME_MODULES = [
  'account', 'capture', 'sync', 'today', 'tasks', 'sessions', 'security', 'data',
] as const;
export type HomeModule = (typeof HOME_MODULES)[number];

const Module = z.enum(HOME_MODULES);
const Order = z.array(Module)
  .length(HOME_MODULES.length)
  .refine((v) => new Set(v).size === v.length, 'order 不能包含重复模块');

/** 布局配置契约：order 为 8 个模块的排列，hidden 为要隐藏的模块子集，均强校验防注入。 */
export const LayoutSchema = z.object({
  order: Order,
  hidden: z.array(Module).refine((v) => new Set(v).size === v.length, 'hidden 不能重复'),
}).strict();

export type LayoutConfig = z.infer<typeof LayoutSchema>;

export const DEFAULT_LAYOUT: LayoutConfig = {
  order: [...HOME_MODULES],
  hidden: [],
};

export interface ModuleMeta {
  id: HomeModule;
  label: string;
  emoji: string;
}

/** 供布局编辑器展示的模块元信息，顺序与默认布局一致。 */
export const MODULE_META: ModuleMeta[] = [
  { id: 'account', label: '账户信息', emoji: '👤' },
  { id: 'capture', label: '快捷记录', emoji: '✍️' },
  { id: 'sync', label: '同步状态', emoji: '🔄' },
  { id: 'today', label: '今日概览', emoji: '📊' },
  { id: 'tasks', label: '任务清单', emoji: '✅' },
  { id: 'sessions', label: '设备会话', emoji: '💻' },
  { id: 'security', label: '修改密码', emoji: '🔒' },
  { id: 'data', label: '数据工具', emoji: '💾' },
];

/** 读取布局；损坏或不完整配置退回默认，不让脏数据导致首页白屏。 */
export function readLayout(db: AppDb, userId: string): LayoutConfig {
  const raw = readPref(db, userId).layout;
  if (!raw) return { order: [...HOME_MODULES], hidden: [] };
  const parsed = LayoutSchema.safeParse(raw);
  return parsed.success ? parsed.data : { order: [...HOME_MODULES], hidden: [] };
}

/**
 * 写入布局：合并进 preferences.data.layout，仍走 preference 同步实体。
 * base 取服务端当前行，避免多端写入误判为冲突（布局是整块配置，最后写入胜出）。
 */
export function writeLayout(
  db: AppDb,
  userId: string,
  cfg: LayoutConfig,
  clientOpId: string
): { layout: LayoutConfig; result: sync.WriteResult } {
  const row = db.select().from(preferences).where(eq(preferences.userId, userId)).get();
  const data = { ...readPref(db, userId), layout: cfg };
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
  return { layout: cfg, result };
}

export function exportLayout(cfg: LayoutConfig) {
  return { version: 1, kind: 'layout', exportedAt: new Date().toISOString(), layout: cfg };
}
