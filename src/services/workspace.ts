import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { preferences } from '../db/schema';
import * as sync from './sync';
import { readPref } from './theme';

/**
 * 工作台名称配置：复用 preferences.data.workspace，不新开表、不新写同步协议。
 * 校验红线：必填、≤20 字符、去首尾空白、禁控制字符与换行、拒绝未知字段。
 */
const SafeText = z
  .string()
  .transform((s) => s.trim())
  .refine((s) => s.length > 0, '不能为空')
  .refine((s) => s.length <= 20, '不能超过 20 个字符')
  .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), '不能包含控制字符或换行');

export const WorkspaceSchema = z
  .object({
    name: SafeText,
    subtitle: z
      .string()
      .transform((s) => s.trim())
      .refine((s) => s.length <= 60, '一句话说明不能超过 60 个字符')
      .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), '不能包含控制字符或换行')
      .optional(),
    emoji: z
      .string()
      .transform((s) => s.trim())
      .refine((s) => s.length <= 8, '图标不能超过 8 个字符')
      .refine((s) => !/[\u0000-\u001f\u007f<>]/.test(s), '图标包含非法字符')
      .optional(),
  })
  .strict();

export type WorkspaceConfig = z.infer<typeof WorkspaceSchema>;

/** 应用内默认名。未登录/未配置/脏数据统一回落到这里。 */
export const DEFAULT_WORKSPACE: WorkspaceConfig = { name: '我的工作台' };

/** 产品通用名：与用户自定义名区分——应用内自称用 workspace.name，通用文案保留产品名。 */
export const PRODUCT_NAME = '拾光 · 知识';

/** 读取用户工作台配置；损坏或非法配置退回默认值，不让脏数据白屏。 */
export function readWorkspace(db: AppDb, userId: string): WorkspaceConfig {
  const raw = readPref(db, userId).workspace;
  if (!raw) return { ...DEFAULT_WORKSPACE };
  const parsed = WorkspaceSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ...DEFAULT_WORKSPACE };
}

/**
 * 写入工作台配置：合并进 preferences.data.workspace，仍走 preference 同步实体。
 * base 取服务端当前行，避免多端写入误判为冲突（整块配置最后写入胜出）。
 */
export function writeWorkspace(
  db: AppDb,
  userId: string,
  cfg: WorkspaceConfig,
  clientOpId: string
): { workspace: WorkspaceConfig; result: sync.WriteResult } {
  const row = db.select().from(preferences).where(eq(preferences.userId, userId)).get();
  const data = { ...readPref(db, userId), workspace: cfg };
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
  return { workspace: cfg, result };
}

/** 重置为默认名。 */
export function resetWorkspace(db: AppDb, userId: string, clientOpId: string) {
  return writeWorkspace(db, userId, { ...DEFAULT_WORKSPACE }, clientOpId);
}

/**
 * 文件名清洗：去掉路径穿越与非法字符，控制长度。用于导出 JSON / 备份文件名。
 * 名称来自 zod 校验后的配置，这里再清洗一次是纵深防御。
 */
export function safeFileName(name: string, fallback = '我的工作台'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '')
    .replace(/^[.\s]+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 20);
  return cleaned || fallback;
}
