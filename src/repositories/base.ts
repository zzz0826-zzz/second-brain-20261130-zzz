import { and, eq, isNull } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

/**
 * 所有业务查询的统一归属过滤入口。
 * user_id 永远来自 req.auth.user.id，禁止接受请求体或查询参数传入的归属。
 */
export function byOwner(
  userIdColumn: AnySQLiteColumn,
  deletedAtColumn: AnySQLiteColumn | null,
  userId: string
) {
  return deletedAtColumn
    ? and(eq(userIdColumn, userId), isNull(deletedAtColumn))
    : eq(userIdColumn, userId);
}
