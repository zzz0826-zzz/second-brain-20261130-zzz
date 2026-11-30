import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { preferences } from '../db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { requireAuth } from '../plugins/auth';
import { AppError } from '../plugins/error';
import { parse } from '../plugins/validate';
import * as sync from '../services/sync';

const OpId = z.string().min(1).max(128);
const Base = z.object({ updatedAt: z.string(), values: z.record(z.unknown()) });
const Fields = z.record(z.unknown());
const IdParam = z.object({ id: z.string().min(1).max(128) }).strict();
const SyncQuery = z
  .object({ since: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(200) })
  .strict();

const CreateTask = z
  .object({
    clientOpId: OpId,
    title: z.string().trim().min(1).max(300),
    status: z.enum(['todo', 'doing', 'done']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    note: z.string().max(5000).nullable().optional(),
    projectId: z.string().max(128).nullable().optional(),
    parentId: z.string().max(128).nullable().optional(),
    sortOrder: z.number().int().min(-100000).max(100000).optional(),
    recurrence: z.string().max(500).nullable().optional(),
    completedAt: z.string().nullable().optional(),
  })
  .strict();

const CreateNote = z
  .object({
    clientOpId: OpId,
    title: z.string().trim().min(1).max(300),
    content: z.string().max(20000).optional(),
    category: z.string().trim().max(40).optional(),
    noteDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  })
  .strict();

const CreateTag = z.object({
  clientOpId: OpId, name: z.string().trim().min(1).max(40), color: z.string().max(20).optional(),
}).strict();
const CreateProject = z.object({
  clientOpId: OpId, name: z.string().trim().min(1).max(80),
  emoji: z.string().max(16).nullable().optional(), description: z.string().max(2000).nullable().optional(),
}).strict();
const CreateTaskTag = z.object({ clientOpId: OpId, taskId: z.string().min(1), tagId: z.string().min(1) }).strict();
const CreateNoteTag = z.object({ clientOpId: OpId, noteId: z.string().min(1), tagId: z.string().min(1) }).strict();
const CreatePomodoro = z.object({
  clientOpId: OpId, taskId: z.string().min(1).nullable().optional(),
  startedAt: z.string().min(1), endedAt: z.string().nullable().optional(),
  durationSec: z.number().int().min(0).max(86400).default(0),
}).strict();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CreateHabit = z.object({
  clientOpId: OpId, name: z.string().trim().min(1).max(80),
  rule: z.string().max(200).nullable().optional(),
  target: z.number().int().min(1).max(100).nullable().optional(),
}).strict();
const CreateHabitCheckin = z.object({
  clientOpId: OpId, habitId: z.string().min(1).max(128), day: Day,
}).strict();
const CreateNotification = z.object({
  clientOpId: OpId, type: z.string().trim().min(1).max(60),
  payload: z.string().max(4000).nullable().optional(),
  dueAt: z.string().nullable().optional(), readAt: z.string().nullable().optional(),
}).strict();

const UpdateBody = z.object({ clientOpId: OpId, base: Base, fields: Fields }).strict();
const DeleteBody = z.object({ clientOpId: OpId }).strict();
const ENTITY_PATHS: Record<sync.EntityName, string> = {
  task: 'tasks', note: 'notes', preference: 'preferences', tag: 'tags', project: 'projects',
  taskTag: 'task-tags', noteTag: 'note-tags', pomodoro: 'pomodoros',
  habit: 'habits', habitCheckin: 'habit-checkins', notification: 'notifications',
};

const CREATE_SCHEMAS: Record<sync.EntityName, z.ZodTypeAny> = {
  task: CreateTask, note: CreateNote, preference: CreateTask,
  tag: CreateTag, project: CreateProject, taskTag: CreateTaskTag, noteTag: CreateNoteTag, pomodoro: CreatePomodoro,
  habit: CreateHabit, habitCheckin: CreateHabitCheckin, notification: CreateNotification,
};

const ResolveBody = z
  .object({
    entity: z.enum(sync.ENTITY_NAMES as [sync.EntityName, ...sync.EntityName[]]),
    id: z.string().min(1),
    clientOpId: OpId,
    choice: z.enum(['server', 'client']),
    fields: Fields.optional(),
  })
  .strict();

const PrefBody = z
  .object({ clientOpId: OpId, data: z.record(z.unknown()), base: Base })
  .strict();

export const entityRoutes: FastifyPluginAsync<{ db: AppDb; config: Config }> = async (app, opts) => {
  const { db } = opts;

  app.get('/sync', async (req) => {
    const auth = await requireAuth(req);
    const query = parse(SyncQuery, req.query);
    return sync.fetchChanges(db, auth.user.id, sync.decodeCursor(query.since), query.limit);
  });

  app.post('/sync/resolve', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(ResolveBody, req.body);
    const item = sync.resolveConflict(db, auth.user.id, body);
    app.broadcastChange(auth.user.id, {
      entity: body.entity,
      action: body.choice === 'client' ? 'update' : 'resolve-server',
      id: body.id,
      updatedAt: new Date().toISOString(),
    });
    return { item };
  });

  function bind(entity: sync.EntityName) {
    const path = ENTITY_PATHS[entity];
    const CreateSchema = CREATE_SCHEMAS[entity];

    app.get(`/${path}`, async (req) => {
      const auth = await requireAuth(req);
      const table = sync.tableOf(entity) as any;
      const items = db
        .select()
        .from(table)
        .where(and(eq(table.userId, auth.user.id), isNull(table.deletedAt)))
        .all();
      return { items };
    });

    app.post(`/${path}`, async (req, reply) => {
      const auth = await requireAuth(req);
      if (sync.recordCount(db, auth.user.id) >= opts.config.MAX_RECORDS) {
        throw new AppError('QUOTA_EXCEEDED', 429, '记录数已达上限');
      }
      const body = parse(CreateSchema, req.body);
      if (entity === 'habitCheckin') {
        const { habitId, day } = body as unknown as { habitId: string; day: string };
        const habitTable = sync.tableOf('habit') as any;
        const checkinTable = sync.tableOf('habitCheckin') as any;
        const habit = db
          .select()
          .from(habitTable)
          .where(and(eq(habitTable.id, habitId), eq(habitTable.userId, auth.user.id), isNull(habitTable.deletedAt)))
          .get();
        if (!habit) throw new AppError('NOT_FOUND', 404, '习惯不存在');
        const existing = db
          .select()
          .from(checkinTable)
          .where(and(
            eq(checkinTable.userId, auth.user.id),
            eq(checkinTable.habitId, habitId),
            eq(checkinTable.day, day),
            isNull(checkinTable.deletedAt)
          ))
          .get();
        if (existing) return reply.code(200).send({ status: 'deduped', item: existing });
      }
      const result = sync.writeEntity(db, auth.user.id, {
        entity,
        op: 'create',
        clientOpId: body.clientOpId,
        fields: body as unknown as Record<string, unknown>,
      });
      if (result.status === 'ok') {
        app.broadcastChange(auth.user.id, {
          entity,
          action: 'create',
          id: (result.item?.id as string) ?? null,
          updatedAt: new Date().toISOString(),
        });
      }
      return reply.code(result.status === 'deduped' ? 200 : 201).send(result);
    });

    app.patch(`/${path}/:id`, async (req, reply) => {
      const auth = await requireAuth(req);
      const params = parse(IdParam, req.params);
      const body = parse(UpdateBody, req.body);
      const result = sync.writeEntity(db, auth.user.id, {
        entity,
        op: 'update',
        id: params.id,
        clientOpId: body.clientOpId,
        base: body.base,
        fields: body.fields,
      });
      if (result.status === 'conflict') return reply.code(409).send(result);
      if (result.status === 'ok') {
        app.broadcastChange(auth.user.id, {
          entity,
          action: 'update',
          id: params.id,
          updatedAt: new Date().toISOString(),
        });
      }
      return result;
    });

    app.delete(`/${path}/:id`, async (req) => {
      const auth = await requireAuth(req);
      const params = parse(IdParam, req.params);
      const body = parse(DeleteBody, req.body);
      const result = sync.writeEntity(db, auth.user.id, {
        entity,
        op: 'delete',
        id: params.id,
        clientOpId: body.clientOpId,
      });
      if (result.status === 'ok') {
        app.broadcastChange(auth.user.id, {
          entity,
          action: 'delete',
          id: params.id,
          updatedAt: new Date().toISOString(),
        });
      }
      return result;
    });
  }

  bind('task');
  bind('note');
  for (const entity of [
    'tag', 'project', 'taskTag', 'noteTag', 'pomodoro',
    'habit', 'habitCheckin', 'notification',
  ] as sync.EntityName[]) {
    bind(entity);
  }

  app.get('/preferences', async (req) => {
    const auth = await requireAuth(req);
    const row = db.select().from(preferences).where(eq(preferences.userId, auth.user.id)).get();
    return {
      data: row ? JSON.parse(row.data) : {},
      rev: row?.rev ?? 0,
      updatedAt: row?.updatedAt ?? null,
      id: row?.id ?? null,
    };
  });

  app.put('/preferences', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(PrefBody, req.body);
    const existing = db.select().from(preferences).where(eq(preferences.userId, auth.user.id)).get();
    const result = sync.writeEntity(db, auth.user.id, {
      entity: 'preference',
      op: existing ? 'update' : 'create',
      id: existing?.id,
      clientOpId: body.clientOpId,
      base: body.base,
      fields: { data: JSON.stringify(body.data), scope: 'sync' },
    });
    if (result.status === 'ok') {
      app.broadcastChange(auth.user.id, {
        entity: 'preference',
        action: 'update',
        id: existing?.id ?? (result.item?.id as string) ?? null,
        updatedAt: new Date().toISOString(),
      });
    }
    return result;
  });
};
