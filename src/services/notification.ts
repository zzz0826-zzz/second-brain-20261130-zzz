import { and, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import * as sync from './sync';

export type NotificationType = 'welcome' | 'due' | 'system';

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body?: string;
  dueAt?: string | null;
}

/**
 * 服务端事件触发通知。clientOpId 由调用方给定（如 welcome-<userId>、due-<taskId>-<date>），
 * 保证同一事件幂等，不因重复扫描产生多条。
 */
export function emit(
  db: AppDb,
  userId: string,
  input: NotifyInput,
  clientOpId: string
): sync.WriteResult {
  return sync.writeEntity(db, userId, {
    entity: 'notification',
    op: 'create',
    clientOpId: clientOpId.slice(0, 128),
    fields: {
      type: input.type,
      payload: JSON.stringify({ title: input.title, body: input.body ?? '' }),
      dueAt: input.dueAt ?? null,
      readAt: null,
    },
  });
}

export function welcome(db: AppDb, userId: string, nickname: string): sync.WriteResult {
  return emit(
    db,
    userId,
    {
      type: 'welcome',
      title: `欢迎回来，${nickname}`,
      body: '在主题实验室挑一套配色，开始搭建你的第二大脑。',
    },
    `welcome-${userId}`
  );
}

/** 扫描到期任务，为每条生成一条「今天到期」提醒（clientOpId 含 taskId+date 幂等）。 */
export function scanDueTasks(db: AppDb, userId: string, day: string): number {
  const table = sync.tableOf('task') as any;
  const tasks = db
    .select()
    .from(table)
    .where(and(eq(table.userId, userId), isNull(table.deletedAt)))
    .all() as Array<Record<string, any>>;
  let created = 0;
  for (const task of tasks) {
    if (task.dueDate !== day || task.status === 'done') continue;
    const result = emit(
      db,
      userId,
      { type: 'due', title: '任务今天到期', body: String(task.title ?? ''), dueAt: `${day}T09:00:00.000Z` },
      `due-${task.id}-${day}`
    );
    if (result.status === 'ok') created++;
  }
  return created;
}

/** 首次打开通知中心时确保欢迎通知存在（clientOpId 幂等，不污染注册后的 sync 基线）。 */
export function ensureWelcome(db: AppDb, userId: string, nickname: string): void {
  welcome(db, userId, nickname);
}

/** 通知列表按用户隔离，未读在前、时间倒序；返回体去掉 userId。 */
export function listNotifications(db: AppDb, userId: string) {
  const table = sync.tableOf('notification') as any;
  const rows = db
    .select()
    .from(table)
    .where(and(eq(table.userId, userId), isNull(table.deletedAt)))
    .all() as Array<Record<string, any>>;
  const items: Array<Record<string, any>> = rows
    .map((r): Record<string, any> => {
      const { userId: _uid, ...rest } = r;
      let payload: { title?: string; body?: string } = {};
      try {
        payload = JSON.parse(String(rest.payload ?? '{}'));
      } catch {
        payload = {};
      }
      return { ...rest, title: payload.title ?? '', body: payload.body ?? '' };
    })
    .sort((a, b) => {
      if (Boolean(a.readAt) !== Boolean(b.readAt)) return a.readAt ? 1 : -1;
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
  return { items, unread: items.filter((n) => !n.readAt).length };
}
