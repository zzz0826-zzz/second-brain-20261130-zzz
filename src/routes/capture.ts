import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import { tags } from '../db/schema';
import { requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import { parseCapture } from '../services/capture';
import * as sync from '../services/sync';
import { itemOf } from '../services/sync';

const Body = z
  .object({
    text: z.string().trim().min(1).max(1000),
    clientOpId: z.string().min(1).max(128),
    // 前端传本地日期，避免服务端时区把"今天/明天"算偏一天
    localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .strict();

export const captureRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;

  app.post('/capture', async (req, reply) => {
    const auth = await requireAuth(req);
    const body = parse(Body, req.body);
    const parsed = parseCapture(body.text, body.localDate ?? new Date().toISOString().slice(0, 10));
    const entity = parsed.kind;
    const fields =
      entity === 'task'
        ? {
            title: parsed.title,
            status: 'todo',
            priority: parsed.priority,
            dueDate: parsed.dueDate,
            note: null,
          }
        : {
            title: parsed.title,
            content: parsed.content,
            category: parsed.category,
            noteDate: parsed.dueDate,
          };

    const result = sync.writeEntity(db, auth.user.id, {
      entity,
      op: 'create',
      clientOpId: body.clientOpId,
      fields,
    });
    const entityId = String(itemOf(result)?.id ?? '');

    const tagIds: string[] = [];
    for (const name of parsed.tags) {
      const existing = db
        .select()
        .from(tags)
        .where(and(eq(tags.userId, auth.user.id), eq(tags.name, name), isNull(tags.deletedAt)))
        .get();
      let tag = existing;
      if (!tag) {
        const created = sync.writeEntity(db, auth.user.id, {
          entity: 'tag',
          op: 'create',
          clientOpId: `${body.clientOpId}-tag-${name}`.slice(0, 128),
          fields: { name, color: null },
        });
        tag = db.select().from(tags).where(eq(tags.id, String(itemOf(created)?.id ?? ''))).get() ?? undefined;
      }
      if (!tag) continue;
      sync.writeEntity(db, auth.user.id, {
        entity: entity === 'task' ? 'taskTag' : 'noteTag',
        op: 'create',
        clientOpId: `${body.clientOpId}-link-${name}`.slice(0, 128),
        fields: entity === 'task' ? { taskId: entityId, tagId: tag.id } : { noteId: entityId, tagId: tag.id },
      });
      tagIds.push(tag.id);
    }

    if (result.status === 'ok') {
      app.broadcastChange(auth.user.id, {
        entity,
        action: 'create',
        id: entityId,
        updatedAt: new Date().toISOString(),
      });
    }
    return reply.code(result.status === 'deduped' ? 200 : 201).send({
      entity,
      id: entityId,
      parsed,
      tagIds,
      deduped: result.status === 'deduped',
    });
  });
};
