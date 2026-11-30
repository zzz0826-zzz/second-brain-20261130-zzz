import { describe, expect, it } from 'vitest';
import { makeApp, validPassword } from './helpers';

async function user(agent: ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>, email: string) {
  const res = await agent.post('/api/v1/auth/register').send({ email, nickname: email.split('@')[0], password: validPassword });
  expect(res.status).toBe(201);
  return agent;
}

function op(n: number) { return `s3-op-${Date.now()}-${n}`; }

describe('S3 业务路由与隔离', () => {
  it('Capture 写入任务：日期、优先级、标签均落库', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's3-capture@example.com');
    const res = await a.post('/api/v1/capture').send({
      text: '! 明天 交方案 #工作',
      clientOpId: op(1),
      localDate: '2026-11-30',
    }).expect(201);
    expect(res.body.entity).toBe('task');
    expect(res.body.parsed.title).toBe('交方案');
    expect(res.body.parsed.dueDate).toBe('2026-12-01');
    expect(res.body.parsed.priority).toBe('high');
    expect(res.body.tagIds).toHaveLength(1);

    const view = await a.get('/api/v1/tasks/view').expect(200);
    const task = view.body.items.find((t: any) => t.title === '交方案');
    expect(task).toBeDefined();
    expect(task.dueDate).toBe('2026-12-01');
    expect(task.priority).toBe('high');
    expect(task.tags).toEqual(['工作']);
  });

  it('Capture 写入记忆并自动分类，重复 clientOpId 幂等', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's3-capture-note@example.com');
    const body = { text: '记个想法：周末去爬山', clientOpId: op(2), localDate: '2026-11-30' };
    const first = await a.post('/api/v1/capture').send(body).expect(201);
    expect(first.body.entity).toBe('note');
    expect(first.body.parsed.category).toBe('想法');
    const again = await a.post('/api/v1/capture').send(body).expect(200);
    expect(again.body.deduped).toBe(true);
    expect(again.body.id).toBe(first.body.id);

    const notes = await a.get('/api/v1/notes/view').expect(200);
    expect(notes.body.items).toHaveLength(1);
    expect(notes.body.items[0].category).toBe('想法');
  });

  it('任务子任务、排序、完成、重复实例与批量更新', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's3-tasks@example.com');
    const parent = (await a.post('/api/v1/tasks').send({ clientOpId: op(3), title: '项目A', dueDate: '2026-12-01' }).expect(201)).body.item.id;
    const child = (await a.post('/api/v1/tasks').send({ clientOpId: op(4), title: '子任务', parentId: parent }).expect(201)).body.item.id;

    const view = await a.get('/api/v1/tasks/view').expect(200);
    expect(view.body.items.find((t: any) => t.id === parent).children).toEqual([child]);

    await a.post('/api/v1/tasks/reorder').send({ clientOpId: op(5), items: [{ id: parent, sortOrder: 9 }, { id: child, sortOrder: 2 }] }).expect(200);
    const ordered = await a.get('/api/v1/tasks/view').expect(200);
    expect(ordered.body.items.find((t: any) => t.id === parent).sortOrder).toBe(9);

    const done = await a.post(`/api/v1/tasks/${parent}/complete`).send({ clientOpId: op(6), done: true }).expect(200);
    expect(done.body.item.status).toBe('done');
    expect(done.body.item.completedAt).toBeTruthy();

    const batch = await a.post('/api/v1/tasks/batch').send({ clientOpId: op(7), ids: [parent, child], fields: { priority: 'high' } }).expect(200);
    expect(batch.body.items).toHaveLength(2);

    const recurring = (await a.post('/api/v1/tasks').send({
      clientOpId: op(8), title: '每天站会', dueDate: '2026-12-01', recurrence: JSON.stringify({ freq: 'daily', interval: 1 }),
    }).expect(201)).body.item.id;
    const first = await a.post(`/api/v1/tasks/${recurring}/recurrence`).send({ clientOpId: op(9) }).expect(200);
    expect(first.body.created).toBe(true);
    expect(first.body.item.dueDate).toBe('2026-12-02');
    const second = await a.post(`/api/v1/tasks/${recurring}/recurrence`).send({ clientOpId: op(10) }).expect(200);
    expect(second.body.created).toBe(false);
    expect(second.body.item.id).toBe(first.body.item.id);
  });

  it('笔记双链解析，关联目标必须在自己账号内', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's3-notes@example.com');
    const first = (await a.post('/api/v1/notes').send({ clientOpId: op(11), title: '决策记录', content: '选择 A 方案' }).expect(201)).body.item.id;
    const second = (await a.post('/api/v1/notes').send({ clientOpId: op(12), title: '会议记录', content: '讨论过程' }).expect(201)).body.item.id;
    await a.post(`/api/v1/notes/${second}/links`).send({ clientOpId: op(13), targetIds: [first] }).expect(200);
    const view = await a.get('/api/v1/notes/view').expect(200);
    const linked = view.body.items.find((n: any) => n.id === second);
    expect(linked.links).toEqual([first]);
    expect(linked.content).toContain('[[决策记录]]');
  });

  it('越权红线：他人资源 id 一律 404，不探测存在性', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's3-iso-a@example.com');
    const b = await user(agent(), 's3-iso-b@example.com');
    const task = (await a.post('/api/v1/tasks').send({ clientOpId: op(14), title: 'A 的任务' }).expect(201)).body.item.id;
    const note = (await a.post('/api/v1/notes').send({ clientOpId: op(15), title: 'A 的笔记' }).expect(201)).body.item.id;
    const tag = (await a.post('/api/v1/tags').send({ clientOpId: op(16), name: 'A 的标签' }).expect(201)).body.item.id;

    await b.post(`/api/v1/tasks/${task}/complete`).send({ clientOpId: op(17), done: true }).expect(404);
    await b.post(`/api/v1/tasks/${task}/recurrence`).send({ clientOpId: op(18) }).expect(404);
    await b.post(`/api/v1/notes/${note}/links`).send({ clientOpId: op(19), targetIds: [note] }).expect(404);
    await b.post('/api/v1/tasks/reorder').send({ clientOpId: op(20), items: [{ id: task, sortOrder: 1 }] }).expect(404);
    await b.post('/api/v1/tasks/batch').send({ clientOpId: op(21), ids: [task], fields: { priority: 'high' } }).expect(404);
    await b.patch(`/api/v1/tags/${tag}`).send({ clientOpId: op(22), base: { updatedAt: new Date().toISOString(), values: {} }, fields: { name: '改' } }).expect(404);
    // 批量中混入他人 id 也整批 404
    const own = (await b.post('/api/v1/tasks').send({ clientOpId: op(23), title: 'B 的任务' }).expect(201)).body.item.id;
    await b.post('/api/v1/tasks/batch').send({ clientOpId: op(24), ids: [own, task], fields: { priority: 'high' } }).expect(404);
  });
});
