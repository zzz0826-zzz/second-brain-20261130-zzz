import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import * as layout from '../services/layout';

const OpId = z.string().min(1).max(128);
const PutLayout = z.object({ clientOpId: OpId, layout: layout.LayoutSchema }).strict();
const ImportPayload = z
  .object({
    version: z.literal(1),
    kind: z.literal('layout').optional(),
    exportedAt: z.string().optional(),
    layout: layout.LayoutSchema,
  })
  .strict();

export const layoutRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;

  app.get('/layout/modules', async () => ({ items: layout.MODULE_META }));

  app.get('/layout', async (req) => {
    const auth = await requireAuth(req);
    return { layout: layout.readLayout(db, auth.user.id) };
  });

  app.put('/layout', async (req, reply) => {
    const auth = await requireAuth(req);
    const body = parse(PutLayout, req.body);
    const { layout: saved, result } = layout.writeLayout(db, auth.user.id, body.layout, body.clientOpId);
    if (result.status === 'ok') {
      app.broadcastChange(auth.user.id, {
        entity: 'preference',
        action: 'update',
        id: (result.item?.id as string) ?? null,
        updatedAt: new Date().toISOString(),
      });
    }
    return reply.send({ layout: saved, status: result.status });
  });

  app.get('/layout/export', async (req) => {
    const auth = await requireAuth(req);
    return layout.exportLayout(layout.readLayout(db, auth.user.id));
  });

  app.post('/layout/import', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(ImportPayload, req.body);
    const clientOpId = `layout-import-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const { layout: saved } = layout.writeLayout(db, auth.user.id, body.layout, clientOpId);
    return { layout: saved, imported: true };
  });
};
