import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { requireAuth } from '../plugins/auth';
import { AppError } from '../plugins/error';
import { parse } from '../plugins/validate';
import * as dashboard from '../services/dashboard';
import * as sync from '../services/sync';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const OpId = z.string().min(1).max(128);
const today = () => new Date().toISOString().slice(0, 10);

const TodayQuery = z.object({ date: Day.optional() }).strict();
const ReviewQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  date: Day.optional(),
}).strict();
const CommandQuery = z.object({ q: z.string().max(100).default('') }).strict();
const CheckinBody = z.object({
  clientOpId: OpId, day: Day, done: z.boolean(),
}).strict();
const ImportBody = z.object({
  version: z.literal(1),
  exportedAt: z.string().optional(),
  items: z.record(z.array(z.record(z.unknown()))),
}).strict();

export const dashboardRoutes: FastifyPluginAsync<{ db: AppDb; config: Config }> = async (app, opts) => {
  const { db, config } = opts;

  app.get('/today', async (req) => {
    const auth = await requireAuth(req);
    const query = parse(TodayQuery, req.query);
    return dashboard.todaySummary(db, auth.user.id, query.date ?? today());
  });

  app.get('/review', async (req) => {
    const auth = await requireAuth(req);
    const query = parse(ReviewQuery, req.query);
    return dashboard.reviewSummary(db, auth.user.id, query.days, query.date ?? today());
  });

  app.get('/commands', async (req) => {
    const auth = await requireAuth(req);
    const query = parse(CommandQuery, req.query);
    return dashboard.commandSearch(db, auth.user.id, query.q);
  });

  app.post('/habits/:id/checkin', async (req, reply) => {
    const auth = await requireAuth(req);
    const params = parse(z.object({ id: z.string().min(1).max(128) }).strict(), req.params);
    const body = parse(CheckinBody, req.body);
    const result = dashboard.checkinHabit(db, auth.user.id, {
      habitId: params.id, day: body.day, done: body.done, clientOpId: body.clientOpId,
    });
    app.broadcastChange(auth.user.id, {
      entity: 'habitCheckin', action: body.done ? 'create' : 'delete',
      id: String(result.item?.id ?? ''), updatedAt: new Date().toISOString(),
    });
    return reply.code(result.status === 'deduped' ? 200 : 201).send(result);
  });

  app.get('/export', async (req, reply) => {
    const auth = await requireAuth(req);
    const data = dashboard.exportData(db, auth.user.id);
    reply.header('Content-Disposition', `attachment; filename="second-brain-${today()}.json"`);
    return data;
  });

  app.post('/import', async (req) => {
    const auth = await requireAuth(req);
    const body = parse(ImportBody, req.body);
    const total = Object.values(body.items).reduce((sum, rows) => sum + rows.length, 0);
    if (total > 2000) throw new AppError('TOO_MANY_RECORDS', 400, '单次导入最多 2000 条');
    if (sync.recordCount(db, auth.user.id) >= config.MAX_RECORDS) {
      throw new AppError('QUOTA_EXCEEDED', 429, '记录数已达上限');
    }
    const result = dashboard.importData(db, auth.user.id, body as dashboard.ImportPayload);
    if (result.imported > 0) {
      app.broadcastChange(auth.user.id, {
        entity: 'task', action: 'import', id: null, updatedAt: new Date().toISOString(),
      });
    }
    return result;
  });
};
