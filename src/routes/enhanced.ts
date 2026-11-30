import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import { noteTags, notes, taskTags, tasks, tags } from '../db/schema';
import { requireAuth } from '../plugins/auth';
import { AppError } from '../plugins/error';
import { parse } from '../plugins/validate';
import * as sync from '../services/sync';
import { itemOf } from '../services/sync';

const Id = z.string().min(1).max(128);
const Ids = z.array(Id).min(1).max(200);
const OpId = z.string().min(1).max(128);

const Reorder = z.object({
  clientOpId: OpId,
  items: z.array(z.object({ id: Id, sortOrder: z.number().int().min(-100000).max(100000) })).min(1).max(200),
}).strict();
const Complete = z.object({ clientOpId: OpId, done: z.boolean() }).strict();
const Batch = z.object({
  clientOpId: OpId,
  ids: Ids,
  fields: z.object({
    status: z.enum(['todo', 'doing', 'done']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    projectId: z.string().nullable().optional(),
  }).strict(),
}).strict();
const Links = z.object({ clientOpId: OpId, targetIds: Ids }).strict();

function baseFor(entity: sync.EntityName, row: Record<string, unknown>) {
  const fields = entity === 'task'
    ? ['title', 'status', 'priority', 'dueDate', 'note', 'projectId', 'parentId', 'sortOrder', 'recurrence', 'completedAt']
    : ['title', 'content', 'category', 'noteDate'];
  const values: Record<string, unknown> = {};
  for (const f of fields) values[f] = row[f] ?? null;
  return { updatedAt: String(row.updatedAt), values };
}

function nextDate(from: string, rule: string): string | null {
  let parsed: { freq: string; interval: number };
  try {
    parsed = JSON.parse(rule) as { freq: string; interval: number };
  } catch {
    return null;
  }
  const interval = Math.max(1, Number(parsed.interval) || 1);
  const d = new Date(`${from}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  if (parsed.freq === 'daily') d.setUTCDate(d.getUTCDate() + interval);
  else if (parsed.freq === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * interval);
  else if (parsed.freq === 'monthly') d.setUTCMonth(d.getUTCMonth() + interval);
  else return null;
  return d.toISOString().slice(0, 10);
}

export const enhancedRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;

  app.get('/tasks/view', async (req) => {
    const auth = await requireAuth(req);
    const list = db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, auth.user.id), isNull(tasks.deletedAt)))
      .orderBy(asc(tasks.sortOrder), asc(tasks.dueDate))
      .all();
    const links = db
      .select()
      .from(taskTags)
      .where(and(eq(taskTags.userId, auth.user.id), isNull(taskTags.deletedAt)))
      .all();
    const tagRows = db
      .select()
      .from(tags)
      .where(and(eq(tags.userId, auth.user.id), isNull(tags.deletedAt)))
      .all();
    const tagName = new Map(tagRows.map((t) => [t.id, t.name]));
    const byTask = new Map<string, string[]>();
    for (const l of links) byTask.set(l.taskId, [...(byTask.get(l.taskId) ?? []), tagName.get(l.tagId) ?? l.tagId]);
    return {
      items: list.map((t) => ({
        ...t,
        tags: byTask.get(t.id) ?? [],
        children: list.filter((c) => c.parentId === t.id).map((c) => c.id),
      })),
    };
  });

  app.post('/tasks/reorder', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(Reorder, req.body);
    const ids = body.items.map((i) => i.id);
    const owned = db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, auth.user.id), inArray(tasks.id, ids), isNull(tasks.deletedAt)))
      .all();
    if (owned.length !== new Set(ids).size) throw new AppError('NOT_FOUND', 404, '任务不存在');
    const items = body.items.map((item, index) => {
      const row = db.select().from(tasks).where(eq(tasks.id, item.id)).get()!;
      const result = sync.writeEntity(db, auth.user.id, {
        entity: 'task', op: 'update', id: item.id,
        clientOpId: `${body.clientOpId}-${index}`.slice(0, 128),
        base: baseFor('task', row as unknown as Record<string, unknown>),
        fields: { sortOrder: item.sortOrder },
      });
      return itemOf(result);
    });
    app.broadcastChange(auth.user.id, { entity: 'task', action: 'reorder', id: null, updatedAt: new Date().toISOString() });
    return { items };
  });

  app.post('/tasks/batch', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(Batch, req.body);
    const ids = [...new Set(body.ids)];
    const owned = db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, auth.user.id), inArray(tasks.id, ids), isNull(tasks.deletedAt)))
      .all();
    if (owned.length !== ids.length) throw new AppError('NOT_FOUND', 404, '任务不存在');
    const items = ids.map((id, index) => {
      const row = db.select().from(tasks).where(eq(tasks.id, id)).get()!;
      const result = sync.writeEntity(db, auth.user.id, {
        entity: 'task', op: 'update', id,
        clientOpId: `${body.clientOpId}-${index}`.slice(0, 128),
        base: baseFor('task', row as unknown as Record<string, unknown>),
        fields: body.fields,
      });
      return itemOf(result);
    });
    app.broadcastChange(auth.user.id, { entity: 'task', action: 'batch', id: null, updatedAt: new Date().toISOString() });
    return { items };
  });

  app.post('/tasks/:id/complete', async (req, reply) => {
    const auth = await requireAuth(req);
    const params = parse(z.object({ id: Id }).strict(), req.params);
    const body = parse(Complete, req.body);
    const row = db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, params.id), eq(tasks.userId, auth.user.id), isNull(tasks.deletedAt)))
      .get();
    if (!row) throw new AppError('NOT_FOUND', 404, '任务不存在');
    const result = sync.writeEntity(db, auth.user.id, {
      entity: 'task', op: 'update', id: params.id, clientOpId: body.clientOpId,
      base: baseFor('task', row as unknown as Record<string, unknown>),
      fields: { status: body.done ? 'done' : 'todo', completedAt: body.done ? new Date().toISOString() : null },
    });
    if (result.status === 'conflict') return reply.code(409).send(result);
    app.broadcastChange(auth.user.id, { entity: 'task', action: 'update', id: params.id, updatedAt: new Date().toISOString() });
    return result;
  });

  app.post('/tasks/:id/recurrence', async (req) => {
    const auth = await requireAuth(req);
    const params = parse(z.object({ id: Id }).strict(), req.params);
    const body = parse(z.object({ clientOpId: OpId }).strict(), req.body);
    const row = db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, params.id), eq(tasks.userId, auth.user.id), isNull(tasks.deletedAt)))
      .get();
    if (!row) throw new AppError('NOT_FOUND', 404, '任务不存在');
    if (!row.recurrence) throw new AppError('NO_RULE', 400, '该任务没有重复规则');
    const due = nextDate(row.dueDate ?? new Date().toISOString().slice(0, 10), row.recurrence);
    if (!due) throw new AppError('BAD_RULE', 400, '重复规则无法解析');
    const duplicate = db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, auth.user.id), eq(tasks.title, row.title), eq(tasks.dueDate, due), isNull(tasks.deletedAt)))
      .get();
    if (duplicate) return { item: duplicate, created: false };
    const result = sync.writeEntity(db, auth.user.id, {
      entity: 'task', op: 'create', clientOpId: body.clientOpId,
      fields: {
        title: row.title, status: 'todo', priority: row.priority, dueDate: due,
        note: row.note, projectId: row.projectId, parentId: null, sortOrder: row.sortOrder,
        recurrence: row.recurrence, completedAt: null,
      },
    });
    app.broadcastChange(auth.user.id, { entity: 'task', action: 'create', id: String(itemOf(result)?.id ?? ''), updatedAt: new Date().toISOString() });
    return { item: itemOf(result), created: true };
  });

  app.get('/notes/view', async (req) => {
    const auth = await requireAuth(req);
    const list = db
      .select()
      .from(notes)
      .where(and(eq(notes.userId, auth.user.id), isNull(notes.deletedAt)))
      .orderBy(asc(notes.updatedAt))
      .all();
    const links = db
      .select()
      .from(noteTags)
      .where(and(eq(noteTags.userId, auth.user.id), isNull(noteTags.deletedAt)))
      .all();
    const tagRows = db
      .select()
      .from(tags)
      .where(and(eq(tags.userId, auth.user.id), isNull(tags.deletedAt)))
      .all();
    const tagName = new Map(tagRows.map((t) => [t.id, t.name]));
    const byNote = new Map<string, string[]>();
    for (const l of links) byNote.set(l.noteId, [...(byNote.get(l.noteId) ?? []), tagName.get(l.tagId) ?? l.tagId]);
    const titleToId = new Map(list.map((n) => [n.title, n.id]));
    return {
      items: list.map((n) => ({
        ...n,
        tags: byNote.get(n.id) ?? [],
        links: [...n.content.matchAll(/\[\[([^\]]+)\]\]/g)]
          .map((m) => titleToId.get((m[1] ?? '').trim()))
          .filter((id): id is string => Boolean(id)),
      })),
    };
  });

  app.post('/notes/:id/links', async (req) => {
    const auth = await requireAuth(req);
    const params = parse(z.object({ id: Id }).strict(), req.params);
    const body = parse(Links, req.body);
    const row = db
      .select()
      .from(notes)
      .where(and(eq(notes.id, params.id), eq(notes.userId, auth.user.id), isNull(notes.deletedAt)))
      .get();
    if (!row) throw new AppError('NOT_FOUND', 404, '笔记不存在');
    const targets = db
      .select()
      .from(notes)
      .where(and(eq(notes.userId, auth.user.id), inArray(notes.id, body.targetIds), isNull(notes.deletedAt)))
      .all();
    if (targets.length !== new Set(body.targetIds).size) throw new AppError('NOT_FOUND', 404, '关联笔记不存在');
    const keep = [...row.content.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[0]);
    const additions = targets.map((t) => `[[${t.title}]]`).filter((s) => !keep.includes(s));
    const content = [row.content.trim(), ...additions].filter(Boolean).join('\n');
    const result = sync.writeEntity(db, auth.user.id, {
      entity: 'note', op: 'update', id: params.id, clientOpId: body.clientOpId,
      base: baseFor('note', row as unknown as Record<string, unknown>),
      fields: { content },
    });
    app.broadcastChange(auth.user.id, { entity: 'note', action: 'update', id: params.id, updatedAt: new Date().toISOString() });
    return result;
  });
};
