import { and, eq, isNull } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import { opDedup } from '../db/schema';
import { AppError } from '../plugins/error';
import * as sync from './sync';

type Row = Record<string, any>;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function dayOf(value: unknown): string {
  return typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : '';
}

function clampDays(days: number): number {
  return Math.min(90, Math.max(1, Math.floor(days)));
}

function publicRow(row: Row): Row {
  const out = { ...row };
  delete out.userId;
  return out;
}

function active(db: AppDb, entity: sync.EntityName, userId: string): Row[] {
  const table = sync.tableOf(entity) as any;
  return db
    .select()
    .from(table)
    .where(and(eq(table.userId, userId), isNull(table.deletedAt)))
    .all() as Row[];
}

function streakFor(days: Set<string>, today: string): number {
  let cursor = days.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (days.has(cursor)) {
    count++;
    cursor = addDays(cursor, -1);
  }
  return count;
}

export function todaySummary(db: AppDb, userId: string, day: string) {
  const tasks = active(db, 'task', userId);
  const notes = active(db, 'note', userId);
  const habits = active(db, 'habit', userId);
  const checkins = active(db, 'habitCheckin', userId).filter((c) => c.day === day);
  const pomodoros = active(db, 'pomodoro', userId).filter((p) => dayOf(p.startedAt) === day);
  const notifications = active(db, 'notification', userId)
    .filter((n) => n.dueAt && String(n.dueAt).slice(0, 10) <= day && !n.readAt)
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));

  const checked = new Set(checkins.map((c) => c.habitId));
  const allCheckins = active(db, 'habitCheckin', userId);
  return {
    date: day,
    tasks: {
      due: publicRows(tasks.filter((t) => t.dueDate === day && t.status !== 'done')),
      overdue: publicRows(tasks.filter((t) => t.dueDate && t.dueDate < day && t.status !== 'done')),
      completed: publicRows(tasks.filter((t) => t.status === 'done' && dayOf(t.completedAt) === day)),
      upcoming: publicRows(
        tasks
          .filter((t) => t.dueDate && t.dueDate > day && t.status !== 'done')
          .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
          .slice(0, 5)
      ),
    },
    notes: publicRows(notes.filter((n) => n.noteDate === day || (!n.noteDate && dayOf(n.createdAt) === day))),
    habits: habits.map((h) => {
      const days = new Set(allCheckins.filter((c) => c.habitId === h.id).map((c) => c.day));
      return {
        ...publicRow(h),
        checked: checked.has(h.id),
        streak: streakFor(days, day),
      };
    }),
    pomodoros: {
      count: pomodoros.length,
      minutes: Math.round(pomodoros.reduce((sum, p) => sum + Number(p.durationSec || 0), 0) / 60),
    },
    notifications: publicRows(notifications.slice(0, 20)),
  };
}

function publicRows(rows: Row[]): Row[] {
  return rows.map(publicRow);
}

export function reviewSummary(db: AppDb, userId: string, days: number, endDay: string) {
  const span = clampDays(days);
  const start = addDays(endDay, -(span - 1));

  const tasks = active(db, 'task', userId);
  const notes = active(db, 'note', userId);
  const habits = active(db, 'habit', userId);
  const checkins = active(db, 'habitCheckin', userId);
  const pomodoros = active(db, 'pomodoro', userId);

  const daily: Array<{ date: string; tasksDone: number; notesCreated: number; checkins: number; focusMinutes: number }> = [];
  for (let i = 0; i < span; i++) {
    const date = addDays(start, i);
    daily.push({
      date,
      tasksDone: tasks.filter((t) => t.status === 'done' && dayOf(t.completedAt) === date).length,
      notesCreated: notes.filter((n) => dayOf(n.createdAt) === date).length,
      checkins: checkins.filter((c) => c.day === date).length,
      focusMinutes: Math.round(
        pomodoros.filter((p) => dayOf(p.startedAt) === date)
          .reduce((sum, p) => sum + Number(p.durationSec || 0), 0) / 60
      ),
    });
  }

  return {
    from: start,
    to: endDay,
    days: span,
    daily,
    totals: {
      tasksDone: daily.reduce((s, d) => s + d.tasksDone, 0),
      notesCreated: daily.reduce((s, d) => s + d.notesCreated, 0),
      checkins: daily.reduce((s, d) => s + d.checkins, 0),
      focusMinutes: daily.reduce((s, d) => s + d.focusMinutes, 0),
      activeDays: daily.filter((d) => d.tasksDone + d.notesCreated + d.checkins + d.focusMinutes > 0).length,
    },
    habits: habits.map((h) => {
      const habitDays = new Set(checkins.filter((c) => c.habitId === h.id).map((c) => c.day));
      const completedDays = daily.filter((d) => habitDays.has(d.date)).length;
      return {
        ...publicRow(h),
        completedDays,
        rate: span ? Math.round((completedDays / span) * 100) : 0,
        streak: streakFor(habitDays, endDay),
      };
    }),
  };
}

export function commandSearch(db: AppDb, userId: string, query: string, limit = 20) {
  const q = query.trim().toLowerCase();
  const commands = [
    { kind: 'command', id: 'cmd:capture', title: '快速捕获', subtitle: '记一条任务或想法' },
    { kind: 'command', id: 'cmd:sync', title: '立即同步', subtitle: '补写离线操作并拉取最新' },
    { kind: 'command', id: 'cmd:review', title: '打开复盘', subtitle: '查看最近 7 天统计' },
    { kind: 'command', id: 'cmd:export', title: '导出全部数据', subtitle: '下载 JSON 备份' },
  ];
  const items: Array<{ kind: string; id: string; title: string; subtitle: string }> = [];
  if (!q || commands.some((c) => c.title.toLowerCase().includes(q) || c.subtitle.includes(q))) {
    items.push(...commands.filter((c) => !q || c.title.toLowerCase().includes(q) || c.subtitle.includes(q)));
  }
  if (!q || q.length >= 1) {
    for (const t of active(db, 'task', userId)) {
      if (q && !`${t.title} ${t.note ?? ''}`.toLowerCase().includes(q)) continue;
      items.push({ kind: 'task', id: t.id, title: t.title, subtitle: `任务 · ${t.status}` });
    }
    for (const n of active(db, 'note', userId)) {
      if (q && !`${n.title} ${n.content ?? ''}`.toLowerCase().includes(q)) continue;
      items.push({ kind: 'note', id: n.id, title: n.title, subtitle: `记忆 · ${n.category}` });
    }
    for (const h of active(db, 'habit', userId)) {
      if (q && !h.name.toLowerCase().includes(q)) continue;
      items.push({ kind: 'habit', id: h.id, title: h.name, subtitle: '习惯 · 去今日打卡' });
    }
  }
  return { items: items.slice(0, limit) };
}

export function checkinHabit(
  db: AppDb,
  userId: string,
  input: { habitId: string; day: string; done: boolean; clientOpId: string }
) {
  if (!DAY_RE.test(input.day)) throw new AppError('VALIDATION_ERROR', 400, '打卡日期格式不合法');
  const habit = active(db, 'habit', userId).find((h) => h.id === input.habitId);
  if (!habit) throw new AppError('NOT_FOUND', 404, '习惯不存在');

  const table = sync.tableOf('habitCheckin') as any;
  const existing = active(db, 'habitCheckin', userId)
    .find((c) => c.habitId === input.habitId && c.day === input.day);

  if (!input.done) {
    if (!existing) return { status: 'ok' as const, item: null, removed: false };
    const result = sync.writeEntity(db, userId, {
      entity: 'habitCheckin', op: 'delete', id: existing.id, clientOpId: input.clientOpId,
    });
    return { ...result, removed: true };
  }

  if (existing) return { status: 'deduped' as const, item: publicRow(existing), removed: false };

  // 同一 clientOpId 撤销后再次打卡时，旧 dedup 指向已删除记录，换新 opId 避免被误判为重复。
  let opId = input.clientOpId;
  const dedup = db
    .select()
    .from(opDedup)
    .where(and(eq(opDedup.userId, userId), eq(opDedup.clientOpId, opId)))
    .get();
  if (dedup) {
    const prior = db.select().from(table).where(eq(table.id, dedup.entityId)).get();
    if (!prior || (prior as Row).deletedAt) opId = `${input.clientOpId}-r${Date.now()}`.slice(0, 128);
  }

  const result = sync.writeEntity(db, userId, {
    entity: 'habitCheckin', op: 'create', clientOpId: opId,
    fields: { habitId: input.habitId, day: input.day },
  });
  return { ...result, removed: false };
}

export interface ImportPayload {
  version: number;
  items: Record<string, Array<Record<string, unknown>>>;
}

const IMPORT_ORDER: sync.EntityName[] = [
  'tag', 'project', 'task', 'note', 'habit', 'habitCheckin',
  'taskTag', 'noteTag', 'pomodoro', 'notification',
];

function fieldsFor(entity: sync.EntityName, row: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const key of sync.fieldsOf(entity)) {
    if (key in row) out[key] = row[key];
  }
  const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (['tag', 'project', 'habit', 'notification'].includes(entity) && !text(out.name ?? out.type)) return null;
  if (entity === 'task' && !text(out.title)) return null;
  if (entity === 'note' && !text(out.title)) return null;
  if (entity === 'habitCheckin' && (typeof out.day !== 'string' || !DAY_RE.test(out.day))) return null;
  if (entity === 'pomodoro' && !text(out.startedAt)) return null;
  if (entity === 'taskTag' && (!text(out.tagId) || !text(out.taskId))) return null;
  if (entity === 'noteTag' && (!text(out.tagId) || !text(out.noteId))) return null;
  return out;
}

export function exportData(db: AppDb, userId: string) {
  const items: Record<string, Row[]> = {};
  for (const entity of sync.ENTITY_NAMES) {
    items[entity] = publicRows(active(db, entity, userId));
  }
  return { version: 1, exportedAt: new Date().toISOString(), items };
}

export function importData(db: AppDb, userId: string, payload: ImportPayload) {
  const idMap = new Map<string, string>();
  const byEntity: Record<string, number> = {};
  let skipped = 0;
  let deduped = 0;

  for (const entity of IMPORT_ORDER) {
    const rows = payload.items[entity] ?? [];
    byEntity[entity] = 0;
    for (const row of rows) {
      const oldId = String(row.id ?? '');
      if (!oldId) { skipped++; continue; }
      const fields = fieldsFor(entity, row);
      if (!fields) { skipped++; continue; }

      let valid = true;
      for (const ref of ['taskId', 'noteId', 'habitId', 'tagId', 'projectId', 'parentId']) {
        if (!(ref in fields)) continue;
        const value = fields[ref];
        if (value === null || value === undefined) {
          if (ref === 'projectId' || ref === 'parentId') fields[ref] = null;
          else { valid = false; break; }
          continue;
        }
        if (typeof value !== 'string' || !value) { valid = false; break; }
        const mapped = idMap.get(value);
        if (!mapped) { valid = false; break; }
        fields[ref] = mapped;
      }
      if (!valid) { skipped++; continue; }

      const clientOpId = `import-${entity}-${oldId}`.slice(0, 128);
      try {
        const result = sync.writeEntity(db, userId, {
          entity, op: 'create', clientOpId, fields,
        });
        if ('item' in result && result.item?.id) {
          idMap.set(oldId, String(result.item.id));
          if (result.status === 'ok') byEntity[entity]++;
          else deduped++;
        } else {
          skipped++;
        }
      } catch {
        skipped++;
      }
    }
  }
  return {
    imported: Object.values(byEntity).reduce((sum, n) => sum + n, 0),
    deduped,
    skipped,
    byEntity,
  };
}
