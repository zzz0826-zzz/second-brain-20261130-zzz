import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppDb } from '../db/client';
import { requireAuth } from '../plugins/auth';
import { parse } from '../plugins/validate';
import * as notifyService from '../services/notification';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, '日期不存在');
const ScanBody = z.object({ date: Day.optional() }).strict();
const today = () => new Date().toISOString().slice(0, 10);

export const notificationRoutes: FastifyPluginAsync<{ db: AppDb }> = async (app, opts) => {
  const { db } = opts;

  app.get('/notification-center', async (req) => {
    const auth = await requireAuth(req);
    notifyService.ensureWelcome(db, auth.user.id, auth.user.nickname);
    return notifyService.listNotifications(db, auth.user.id);
  });

  app.post('/notifications/scan', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(ScanBody, req.body ?? {});
    const created = notifyService.scanDueTasks(db, auth.user.id, body.date ?? today());
    if (created > 0) {
      app.broadcastChange(auth.user.id, {
        entity: 'notification', action: 'create', id: null, updatedAt: new Date().toISOString(),
      });
    }
    return { created };
  });
};
