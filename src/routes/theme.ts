import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import * as theme from '../services/theme';

const OpId = z.string().min(1).max(128);
const PutTheme = z.object({ clientOpId: OpId, theme: theme.ThemeSchema }).strict();
const ImportPayload = z
  .object({
    version: z.literal(1),
    kind: z.literal('theme').optional(),
    exportedAt: z.string().optional(),
    theme: theme.ThemeSchema,
  })
  .strict();

export const themeRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;

  app.get('/theme/presets', async () => ({ items: theme.PRESETS }));

  app.get('/theme', async (req) => {
    const auth = await requireAuth(req);
    return { theme: theme.readTheme(db, auth.user.id) };
  });

  app.put('/theme', async (req, reply) => {
    const auth = await requireAuth(req);
    const body = parse(PutTheme, req.body);
    const { theme: saved, result } = theme.writeTheme(db, auth.user.id, body.theme, body.clientOpId);
    if (result.status === 'ok') {
      app.broadcastChange(auth.user.id, {
        entity: 'preference',
        action: 'update',
        id: (result.item?.id as string) ?? null,
        updatedAt: new Date().toISOString(),
      });
    }
    return reply.send({ theme: saved, status: result.status });
  });

  app.get('/theme/export', async (req) => {
    const auth = await requireAuth(req);
    return theme.exportTheme(theme.readTheme(db, auth.user.id));
  });

  app.post('/theme/import', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(ImportPayload, req.body);
    const clientOpId = `theme-import-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const { theme: saved } = theme.writeTheme(db, auth.user.id, body.theme, clientOpId);
    return { theme: saved, imported: true };
  });
};
