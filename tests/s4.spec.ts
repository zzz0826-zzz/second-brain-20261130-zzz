import { describe, expect, it } from 'vitest';
import { makeApp, validPassword } from './helpers';

type Agent = ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>;

async function user(agent: Agent, email: string): Promise<Agent> {
  const res = await agent
    .post('/api/v1/auth/register')
    .send({ email, nickname: email.split('@')[0], password: validPassword });
  expect(res.status).toBe(201);
  return agent;
}

const DAY = '2026-11-30';
const op = (n: number) => `s4-${Date.now()}-${n}`;

describe('S4 今日聚合、习惯打卡、复盘、命令面板与导出导入', () => {
  it('今日聚合只统计本人数据，习惯打卡、番茄钟与提醒都进入汇总', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's4-today-a@example.com');
    const b = await user(agent(), 's4-today-b@example.com');

    await a.post('/api/v1/tasks').send({ clientOpId: op(1), title: '今日待办', dueDate: DAY }).expect(201);
    await a.post('/api/v1/tasks').send({ clientOpId: op(2), title: '逾期任务', dueDate: '2026-11-29' }).expect(201);
    await a.post('/api/v1/tasks').send({
      clientOpId: op(3), title: '今天完成', status: 'done', completedAt: `${DAY}T09:00:00.000Z`,
    }).expect(201);
    await a.post('/api/v1/tasks').send({ clientOpId: op(4), title: '未来任务', dueDate: '2026-12-05' }).expect(201);
    await a.post('/api/v1/notes').send({ clientOpId: op(5), title: '今日记忆', content: '内容', noteDate: DAY }).expect(201);
    const habit = (await a.post('/api/v1/habits').send({ clientOpId: op(6), name: '读书' }).expect(201)).body.item.id;
    await a.post(`/api/v1/habits/${habit}/checkin`).send({ clientOpId: op(7), day: DAY, done: true }).expect(201);
    await a.post('/api/v1/pomodoros').send({
      clientOpId: op(8), startedAt: `${DAY}T08:00:00.000Z`, durationSec: 1500,
    }).expect(201);
    await a.post('/api/v1/notifications').send({
      clientOpId: op(9), type: '提醒', payload: '喝水', dueAt: `${DAY}T08:00:00.000Z`,
    }).expect(201);

    await b.post('/api/v1/tasks').send({ clientOpId: op(10), title: '他人任务', dueDate: DAY }).expect(201);

    const res = await a.get(`/api/v1/today?date=${DAY}`).expect(200);
    const body = res.body;
    expect(body.date).toBe(DAY);
    expect(body.tasks.due.map((t: any) => t.title)).toEqual(['今日待办']);
    expect(body.tasks.overdue.map((t: any) => t.title)).toEqual(['逾期任务']);
    expect(body.tasks.completed.map((t: any) => t.title)).toEqual(['今天完成']);
    expect(body.tasks.upcoming.map((t: any) => t.title)).toEqual(['未来任务']);
    expect(body.notes.map((n: any) => n.title)).toEqual(['今日记忆']);
    expect(body.habits).toHaveLength(1);
    expect(body.habits[0]).toMatchObject({ name: '读书', checked: true, streak: 1 });
    expect(body.pomodoros).toEqual({ count: 1, minutes: 25 });
    expect(body.notifications.map((n: any) => n.payload)).toEqual(['喝水']);
    expect(JSON.stringify(body)).not.toContain('他人任务');
  });

  it('习惯打卡幂等、可撤销、可再次打卡；他人习惯返回 404', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's4-habit-a@example.com');
    const b = await user(agent(), 's4-habit-b@example.com');
    const habit = (await a.post('/api/v1/habits').send({ clientOpId: op(11), name: '冥想' }).expect(201)).body.item.id;

    await a.post(`/api/v1/habits/${habit}/checkin`).send({ clientOpId: op(12), day: DAY, done: true }).expect(201);
    const again = await a.post(`/api/v1/habits/${habit}/checkin`).send({
      clientOpId: op(13), day: DAY, done: true,
    }).expect(200);
    expect(again.body.status).toBe('deduped');

    const list = await a.get('/api/v1/habit-checkins').expect(200);
    expect(list.body.items).toHaveLength(1);

    const undo = await a.post(`/api/v1/habits/${habit}/checkin`).send({
      clientOpId: op(14), day: DAY, done: false,
    }).expect(201);
    expect(undo.body.removed).toBe(true);
    expect((await a.get('/api/v1/habit-checkins').expect(200)).body.items).toHaveLength(0);

    // 复用最初的 clientOpId 再次打卡：旧 dedup 指向已删除记录，应能重新创建
    await a.post(`/api/v1/habits/${habit}/checkin`).send({ clientOpId: op(12), day: DAY, done: true }).expect(201);
    expect((await a.get('/api/v1/habit-checkins').expect(200)).body.items).toHaveLength(1);

    await b.post(`/api/v1/habits/${habit}/checkin`).send({
      clientOpId: op(15), day: DAY, done: true,
    }).expect(404);
  });

  it('复盘按本人数据计算每日节奏、总量与习惯完成率', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's4-review@example.com');
    await a.post('/api/v1/tasks').send({
      clientOpId: op(16), title: '前天完成', status: 'done', completedAt: '2026-11-30T10:00:00.000Z',
    }).expect(201);
    await a.post('/api/v1/tasks').send({
      clientOpId: op(17), title: '昨天完成', status: 'done', completedAt: '2026-12-01T10:00:00.000Z',
    }).expect(201);
    await a.post('/api/v1/notes').send({ clientOpId: op(18), title: '记录', content: 'x' }).expect(201);
    const habit = (await a.post('/api/v1/habits').send({ clientOpId: op(19), name: '晨跑' }).expect(201)).body.item.id;
    await a.post(`/api/v1/habits/${habit}/checkin`).send({ clientOpId: op(20), day: '2026-11-30', done: true }).expect(201);
    await a.post(`/api/v1/habits/${habit}/checkin`).send({ clientOpId: op(21), day: '2026-12-01', done: true }).expect(201);
    await a.post('/api/v1/pomodoros').send({
      clientOpId: op(22), startedAt: '2026-12-01T08:00:00.000Z', durationSec: 1500,
    }).expect(201);

    const res = await a.get('/api/v1/review?days=7&date=2026-12-01').expect(200);
    expect(res.body.from).toBe('2026-11-25');
    expect(res.body.to).toBe('2026-12-01');
    expect(res.body.daily).toHaveLength(7);
    expect(res.body.totals.tasksDone).toBe(2);
    expect(res.body.totals.notesCreated).toBe(1);
    expect(res.body.totals.checkins).toBe(2);
    expect(res.body.totals.focusMinutes).toBe(25);
    expect(res.body.habits[0]).toMatchObject({ completedDays: 2, streak: 2, rate: 29 });
  });

  it('命令面板只返回本人任务/记忆/习惯，参数越界返回 400', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's4-command-a@example.com');
    const b = await user(agent(), 's4-command-b@example.com');
    await a.post('/api/v1/tasks').send({ clientOpId: op(23), title: '关键任务' }).expect(201);
    await a.post('/api/v1/notes').send({ clientOpId: op(24), title: '关键记忆', content: 'x' }).expect(201);
    await a.post('/api/v1/habits').send({ clientOpId: op(25), name: '关键习惯' }).expect(201);
    await b.post('/api/v1/tasks').send({ clientOpId: op(26), title: '不应出现' }).expect(201);

    const res = await a.get('/api/v1/commands?q=关键').expect(200);
    const kinds = res.body.items.map((i: any) => i.kind);
    expect(kinds).toContain('task');
    expect(kinds).toContain('note');
    expect(kinds).toContain('habit');
    expect(JSON.stringify(res.body)).not.toContain('不应出现');

    await a.get('/api/v1/commands?q=' + 'x'.repeat(101)).expect(400);
  });

  it('导出不含 user_id；导入到新账号后按内容重建且重复导入幂等', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's4-export-a@example.com');
    const b = await user(agent(), 's4-export-b@example.com');
    const c = await user(agent(), 's4-import-c@example.com');

    const tag = (await a.post('/api/v1/tags').send({ clientOpId: op(27), name: '导出标签' }).expect(201)).body.item.id;
    const task = (await a.post('/api/v1/tasks').send({
      clientOpId: op(28), title: '导出任务', dueDate: '2026-12-02',
    }).expect(201)).body.item.id;
    await a.post('/api/v1/task-tags').send({ clientOpId: op(29), taskId: task, tagId: tag }).expect(201);
    await a.post('/api/v1/notes').send({ clientOpId: op(30), title: '导出笔记', content: '内容' }).expect(201);
    const habit = (await a.post('/api/v1/habits').send({ clientOpId: op(31), name: '导出习惯' }).expect(201)).body.item.id;
    await a.post(`/api/v1/habits/${habit}/checkin`).send({ clientOpId: op(32), day: DAY, done: true }).expect(201);
    await b.post('/api/v1/tasks').send({ clientOpId: op(33), title: '他人导出任务' }).expect(201);

    const exported = (await a.get('/api/v1/export').expect(200)).body;
    expect(exported.version).toBe(1);
    const text = JSON.stringify(exported);
    expect(text).toContain('导出任务');
    expect(text).not.toContain('他人导出任务');
    expect(text).not.toContain('"userId"');
    expect(text).not.toContain('"user_id"');

    const first = await c.post('/api/v1/import').send(exported).expect(200);
    expect(first.body.imported).toBeGreaterThan(0);
    expect(first.body.skipped).toBe(0);

    const cExport = (await c.get('/api/v1/export').expect(200)).body;
    expect(cExport.items.task).toHaveLength(1);
    expect(cExport.items.task[0].title).toBe('导出任务');
    expect(cExport.items.task[0].id).not.toBe(task);
    expect(cExport.items.note).toHaveLength(1);
    expect(cExport.items.habitCheckin).toHaveLength(1);
    expect(cExport.items.habitCheckin[0].habitId).toBe(cExport.items.habit[0].id);

    const second = await c.post('/api/v1/import').send(exported).expect(200);
    expect(second.body.imported).toBe(0);
    expect(second.body.deduped).toBeGreaterThan(0);
    expect((await c.get('/api/v1/export').expect(200)).body.items.task).toHaveLength(1);

    await c.post('/api/v1/import').send({ version: 2, items: {} }).expect(400);
  });
});
