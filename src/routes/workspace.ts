import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import * as workspace from '../services/workspace';

const OpId = z.string().min(1).max(128);
const PutWorkspace = z
  .object({ clientOpId: OpId, workspace: workspace.WorkspaceSchema })
  .strict();

export const workspaceRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;

  app.get('/workspace', async (req) => {
    const auth = await requireAuth(req);
    return { workspace: workspace.readWorkspace(db, auth.user.id) };
  });

  app.put('/workspace', async (req, reply) => {
    const auth = await requireAuth(req);
    const body = parse(PutWorkspace, req.body);
    const { workspace: saved, result } = workspace.writeWorkspace(
      db, auth.user.id, body.workspace, body.clientOpId
    );
    if (result.status === 'ok') {
      app.broadcastChange(auth.user.id, {
        entity: 'preference',
        action: 'update',
        id: (result.item?.id as string) ?? null,
        updatedAt: new Date().toISOString(),
      });
    }
    return reply.send({ workspace: saved, status: result.status });
  });

  /** 恢复默认名，同样走同步协议广播，让另一端跟着变。 */
  app.post('/workspace/reset', async (req, reply) => {
    const auth = await requireAuth(req);
    const body = parse(z.object({ clientOpId: OpId }).strict(), req.body);
    const { workspace: saved, result } = workspace.resetWorkspace(db, auth.user.id, body.clientOpId);
    if (result.status === 'ok') {
      app.broadcastChange(auth.user.id, {
        entity: 'preference',
        action: 'update',
        id: (result.item?.id as string) ?? null,
        updatedAt: new Date().toISOString(),
      });
    }
    return reply.send({ workspace: saved, status: result.status });
  });
};
