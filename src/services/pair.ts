import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { pairTokens } from '../db/schema';
import { AppError } from '../plugins/error';
import { newId, newToken, sha256 } from './crypto';

/** 配对 token 有效期：10 分钟。 */
const PAIR_TTL_MS = 10 * 60 * 1000;

export interface IssuedPair {
  token: string;                 // 明文，仅此一次返回；服务端只存哈希
  url: string;                   // https://域名/?pair=<token>
  expiresAt: string;
  device: string | null;
}

export interface PairDevice {
  id: string;
  device: string | null;
  pairedDevice: string | null;
  pairedUserId: string | null;
  pairedAt: string | null;
  createdAt: string;
  expiresAt: string;
  used: boolean;
}

function baseUrl(config: Config): string {
  return config.PUBLIC_ORIGIN.replace(/\/+$/, '');
}

/** 签发一次性配对 token：绑定签发用户，仅存哈希，10 分钟有效。 */
export function issuePair(db: AppDb, userId: string, device: string | null, config: Config): IssuedPair {
  const token = newToken();
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + PAIR_TTL_MS).toISOString();
  db.insert(pairTokens).values({
    id: newId(),
    userId,
    tokenHash: sha256(token),
    device: device ?? null,
    pairedDevice: null,
    pairedUserId: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    usedAt: null,
    expiresAt,
    revokedAt: null,
  }).run();
  return {
    token,
    url: `${baseUrl(config)}/?pair=${encodeURIComponent(token)}`,
    expiresAt,
    device: device ?? null,
  };
}

/** 校验 token 是否可用；不可用一律抛错。不返回任何用户数据。 */
export function checkPairToken(db: AppDb, token: string) {
  const row = db.select().from(pairTokens).where(eq(pairTokens.tokenHash, sha256(token))).get();
  if (!row || row.deletedAt) throw new AppError('PAIR_INVALID', 404, '配对链接无效或已被撤销');
  if (row.revokedAt) throw new AppError('PAIR_REVOKED', 410, '配对链接已被撤销');
  if (row.usedAt) throw new AppError('PAIR_USED', 410, '配对链接已被使用，请重新生成');
  if (new Date(row.expiresAt).getTime() <= Date.now()) throw new AppError('PAIR_EXPIRED', 410, '配对链接已过期，请重新生成');
  return row;
}

/**
 * 手机端登录后消费 token：写回配对设备与账号标记，并把 token 置为已使用（一次性）。
 * 关键：配对 token 不等于登录态——本函数只标记关系，绝不签发会话、绝不改变数据归属。
 * 数据仍严格按各自账号 user_id 隔离。
 */
export function consumePair(
  db: AppDb,
  token: string,
  pairedUserId: string,
  pairedDevice: string | null
): { issuerId: string; pairedAt: string } {
  const nowIso = new Date().toISOString();
  // 条件更新保证并发下也只能成功一次：used_at/revoked_at 为空且未过期
  const result = db.update(pairTokens)
    .set({ pairedDevice: pairedDevice ?? null, pairedUserId, usedAt: nowIso, updatedAt: nowIso })
    .where(and(
      eq(pairTokens.tokenHash, sha256(token)),
      isNull(pairTokens.usedAt),
      isNull(pairTokens.revokedAt),
      isNull(pairTokens.deletedAt),
      sql`${pairTokens.expiresAt} > ${nowIso}`,
    ))
    .run();
  if (!result.changes) {
    // 区分原因，给出准确提示
    const row = db.select().from(pairTokens).where(eq(pairTokens.tokenHash, sha256(token))).get();
    if (!row || row.deletedAt || row.revokedAt) throw new AppError('PAIR_INVALID', 404, '配对链接无效或已被撤销');
    if (row.usedAt) throw new AppError('PAIR_USED', 410, '配对链接已被使用，请重新生成');
    throw new AppError('PAIR_EXPIRED', 410, '配对链接已过期，请重新生成');
  }
  const row = db.select().from(pairTokens).where(eq(pairTokens.tokenHash, sha256(token))).get();
  return { issuerId: row!.userId, pairedAt: nowIso };
}

/** PC 端可见的已配对设备列表：仅签发者本人、已使用、未撤销。 */
export function listDevices(db: AppDb, userId: string): PairDevice[] {
  return db.select({
    id: pairTokens.id,
    device: pairTokens.device,
    pairedDevice: pairTokens.pairedDevice,
    pairedUserId: pairTokens.pairedUserId,
    pairedAt: pairTokens.usedAt,
    createdAt: pairTokens.createdAt,
    expiresAt: pairTokens.expiresAt,
    used: sql<boolean>`CASE WHEN ${pairTokens.usedAt} IS NULL THEN 0 ELSE 1 END`,
  })
    .from(pairTokens)
    .where(and(
      eq(pairTokens.userId, userId),
      isNull(pairTokens.deletedAt),
      isNull(pairTokens.revokedAt),
      sql`${pairTokens.usedAt} IS NOT NULL`,
    ))
    .orderBy(sql`${pairTokens.usedAt} DESC`)
    .all()
    .map((r) => ({ ...r, used: Boolean(r.used) }));
}

/** 撤销配对关系（只清标记，不影响任何会话安全模型）。他人 id 返回 404。 */
export function revokePair(db: AppDb, userId: string, id: string): void {
  const result = db.update(pairTokens)
    .set({ revokedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    .where(and(eq(pairTokens.id, id), eq(pairTokens.userId, userId), isNull(pairTokens.revokedAt)))
    .run();
  if (!result.changes) throw new AppError('PAIR_NOT_FOUND', 404, '配对设备不存在');
}
