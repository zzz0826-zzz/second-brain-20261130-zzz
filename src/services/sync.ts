import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import {
  habitCheckins, habits, noteTags, notes, notifications, opDedup,
  pomodoros, preferences, projects, tags, taskTags, tasks,
} from '../db/schema';
import type { NoteRow, TaskRow } from '../db/schema';
import { AppError, Errors } from '../plugins/error';
import { newId } from './crypto';

export type EntityName =
  | 'task' | 'note' | 'preference'
  | 'tag' | 'project' | 'taskTag' | 'noteTag' | 'pomodoro'
  | 'habit' | 'habitCheckin' | 'notification';
export type WriteOp = 'create' | 'update' | 'delete';

export const ENTITY_NAMES: EntityName[] = [
  'task', 'note', 'preference', 'tag', 'project', 'taskTag', 'noteTag', 'pomodoro',
  'habit', 'habitCheckin', 'notification',
];

export interface Cursor {
  updatedAt: string;
  id: string;
}

export interface SyncItem {
  entity: EntityName;
  id: string;
  updatedAt: string;
  rev: number;
  deleted: boolean;
  data: Record<string, unknown>;
}

export interface WriteInput {
  entity: EntityName;
  op: WriteOp;
  clientOpId: string;
  id?: string;
  fields?: Record<string, unknown>;
  base?: { updatedAt: string; values: Record<string, unknown> };
}

export type WriteResult =
  | { status: 'ok' | 'deduped'; item: Record<string, unknown> | null }
  | { status: 'conflict'; server: Record<string, unknown>; client: Record<string, unknown>; fields: string[] };

export function itemOf(result: WriteResult): Record<string, unknown> | null {
  return 'item' in result ? result.item : null;
}

export function tableOf(entity: EntityName) {
  return ENTITY_TABLE[entity];
}

export function fieldsOf(entity: EntityName): string[] {
  return [...ALLOWED_FIELDS[entity]];
}

const ENTITY_TABLE = {
  task: tasks, note: notes, preference: preferences,
  tag: tags, project: projects, taskTag: taskTags, noteTag: noteTags, pomodoro: pomodoros,
  habit: habits, habitCheckin: habitCheckins, notification: notifications,
} as const;
const ALLOWED_FIELDS: Record<EntityName, string[]> = {
  task: ['title', 'status', 'priority', 'dueDate', 'note', 'projectId', 'parentId', 'sortOrder', 'recurrence', 'completedAt'],
  note: ['title', 'content', 'category', 'noteDate'],
  preference: ['data', 'scope'],
  tag: ['name', 'color'],
  project: ['name', 'emoji', 'description'],
  taskTag: ['taskId', 'tagId'],
  noteTag: ['noteId', 'tagId'],
  pomodoro: ['taskId', 'startedAt', 'endedAt', 'durationSec'],
  habit: ['name', 'rule', 'target'],
  habitCheckin: ['habitId', 'day'],
  notification: ['type', 'payload', 'dueAt', 'readAt'],
};

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<Cursor>;
    if (typeof parsed.updatedAt === 'string' && typeof parsed.id === 'string') {
      return { updatedAt: parsed.updatedAt, id: parsed.id };
    }
  } catch {
    // 落到下方统一错误
  }
  throw new AppError('BAD_CURSOR', 400, '同步游标不合法');
}

function pick(row: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = row[f] ?? null;
  return out;
}

function publicRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  delete out.userId;
  return out;
}

function getRow(db: AppDb, entity: EntityName, id: string, userId: string): Record<string, unknown> | null {
  const table = ENTITY_TABLE[entity] as any;
  const row = db
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.userId, userId), isNull(table.deletedAt)))
    .get();
  return (row as Record<string, unknown>) ?? null;
}

export function fetchChanges(db: AppDb, userId: string, since: Cursor | null, limit = 200) {
  const collected: SyncItem[] = [];
  for (const entity of ENTITY_NAMES) {
    const table = ENTITY_TABLE[entity] as any;
    const where = since
      ? and(
          eq(table.userId, userId),
          or(
            gt(table.updatedAt, since.updatedAt),
            and(eq(table.updatedAt, since.updatedAt), gt(table.id, since.id))
          )
        )
      : eq(table.userId, userId);
    const rows = db
      .select()
      .from(table)
      .where(where)
      .orderBy(asc(table.updatedAt), asc(table.id))
      .limit(limit + 1)
      .all() as Record<string, unknown>[];
    for (const row of rows) {
      collected.push({
        entity,
        id: String(row.id),
        updatedAt: String(row.updatedAt),
        rev: Number(row.rev),
        deleted: row.deletedAt != null,
        data: publicRow(row),
      });
    }
  }
  collected.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id));
  const hasMore = collected.length > limit;
  const items = hasMore ? collected.slice(0, limit) : collected;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor({ updatedAt: last.updatedAt, id: last.id }) : null,
    serverTime: new Date().toISOString(),
  };
}

function findDedup(db: AppDb, userId: string, clientOpId: string) {
  return db
    .select()
    .from(opDedup)
    .where(and(eq(opDedup.userId, userId), eq(opDedup.clientOpId, clientOpId)))
    .get();
}

function recordDedup(
  tx: any,
  userId: string,
  clientOpId: string,
  entity: EntityName,
  entityId: string,
  action: WriteOp | 'resolve'
): void {
  tx.insert(opDedup)
    .values({
      userId,
      clientOpId,
      entity,
      entityId,
      action,
      result: entityId,
      createdAt: new Date().toISOString(),
    })
    .run();
}

function sanitize(entity: EntityName, fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ALLOWED_FIELDS[entity]) {
    if (Object.prototype.hasOwnProperty.call(fields, key)) out[key] = fields[key];
  }
  return out;
}

function norm(value: unknown): string {
  return value === undefined || value === null ? 'null' : JSON.stringify(value);
}

export function writeEntity(db: AppDb, userId: string, input: WriteInput): WriteResult {
  const dedup = findDedup(db, userId, input.clientOpId);
  if (dedup) {
    return { status: 'deduped', item: getRow(db, dedup.entity as EntityName, dedup.entityId, userId) };
  }

  const table = ENTITY_TABLE[input.entity] as any;
  const now = new Date().toISOString();

  if (input.op === 'create') {
    const id = newId();
    const values = sanitize(input.entity, input.fields ?? {});
    db.transaction((tx: any) => {
      tx.insert(table)
        .values({ ...values, id, userId, createdAt: now, updatedAt: now, deletedAt: null, rev: 1, clientOpId: input.clientOpId })
        .run();
      recordDedup(tx, userId, input.clientOpId, input.entity, id, 'create');
    });
    return { status: 'ok', item: getRow(db, input.entity, id, userId) };
  }

  if (!input.id) throw Errors.badRequest('缺少记录 id');
  const row = getRow(db, input.entity, input.id, userId);
  if (!row) throw Errors.notFound();

  if (input.op === 'delete') {
    db.transaction((tx: any) => {
      tx.update(table)
        .set({ deletedAt: now, updatedAt: now, rev: Number(row.rev) + 1, clientOpId: input.clientOpId })
        .where(and(eq(table.id, input.id), eq(table.userId, userId)))
        .run();
      recordDedup(tx, userId, input.clientOpId, input.entity, input.id!, 'delete');
    });
    return { status: 'ok', item: null };
  }

  const fields = sanitize(input.entity, input.fields ?? {});
  const baseValues = input.base?.values ?? {};
  const serverFields = ALLOWED_FIELDS[input.entity].filter((f) => norm(row[f]) !== norm(baseValues[f]));
  const clientFields = Object.keys(fields);
  const conflicts = clientFields.filter((f) => serverFields.includes(f));

  if (conflicts.length) {
    return {
      status: 'conflict',
      server: publicRow(row),
      client: fields,
      fields: conflicts,
    };
  }

  db.transaction((tx: any) => {
    tx.update(table)
      .set({ ...fields, updatedAt: now, rev: Number(row.rev) + 1, clientOpId: input.clientOpId })
      .where(and(eq(table.id, input.id), eq(table.userId, userId)))
      .run();
    recordDedup(tx, userId, input.clientOpId, input.entity, input.id!, 'update');
  });
  return { status: 'ok', item: getRow(db, input.entity, input.id, userId) };
}

export function resolveConflict(
  db: AppDb,
  userId: string,
  input: { entity: EntityName; id: string; clientOpId: string; choice: 'server' | 'client'; fields?: Record<string, unknown> }
): Record<string, unknown> | null {
  const dedup = findDedup(db, userId, input.clientOpId);
  if (dedup) return getRow(db, dedup.entity as EntityName, dedup.entityId, userId);
  const row = getRow(db, input.entity, input.id, userId);
  if (!row) throw Errors.notFound();

  if (input.choice === 'client') {
    const table = ENTITY_TABLE[input.entity] as any;
    const now = new Date().toISOString();
    const fields = sanitize(input.entity, input.fields ?? {});
    db.transaction((tx: any) => {
      tx.update(table)
        .set({ ...fields, updatedAt: now, rev: Number(row.rev) + 1, clientOpId: input.clientOpId })
        .where(and(eq(table.id, input.id), eq(table.userId, userId)))
        .run();
      recordDedup(tx, userId, input.clientOpId, input.entity, input.id, 'resolve');
    });
    return getRow(db, input.entity, input.id, userId);
  }

  // 选择服务端版本：不写业务表，仅记录本次操作，避免弱网重试重复弹冲突
  db.transaction((tx: any) => {
    recordDedup(tx, userId, input.clientOpId, input.entity, input.id, 'resolve');
  });
  return publicRow(row);
}

export function recordCount(db: AppDb, userId: string): number {
  const t = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.userId, userId), isNull(tasks.deletedAt))).all();
  const n = db.select({ id: notes.id }).from(notes).where(and(eq(notes.userId, userId), isNull(notes.deletedAt))).all();
  return t.length + n.length;
}

export type { TaskRow, NoteRow };
