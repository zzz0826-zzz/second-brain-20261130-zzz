import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { makeApp, validPassword } from './helpers';
import { tasks } from '../src/db/schema';

const base = '/api/v1';

async function signup(agent: ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>, email: string) {
  await agent
    .post(`${base}/auth/register`)
    .send({ email, nickname: email.split('@')[0], password: validPassword })
    .expect(201);
}

function create(agent: ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>, opId: string, title: string) {
  return agent.post(`${base}/tasks`).send({ clientOpId: opId, title });
}

describe('同步协议 (S2)', () => {
  it('两套迁移都包含同步公共列与幂等索引', () => {
    for (const driver of ['sqlite', 'postgres']) {
      const sqlText = fs.readFileSync(path.resolve(`migrations/${driver}/0001_sync.sql`), 'utf8');
      expect(sqlText).toContain('deleted_at');
      expect(sqlText).toContain('rev INTEGER');
      expect(sqlText).toContain('client_op_id');
      expect(sqlText).toContain('tasks_op_uq');
      expect(sqlText).toContain('op_dedup');
    }
  });

  it('复合游标分页不丢记录', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await signup(a, 'cursor@example.com');
    for (let i = 1; i <= 3; i++) await create(a, `op-cursor-${i}`, `任务 ${i}`).expect(201);

    const first = await a.get(`${base}/sync?limit=2`).expect(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await a.get(`${base}/sync?limit=2&since=${encodeURIComponent(first.body.nextCursor)}`).expect(200);
    expect(second.body.items).toHaveLength(1);
    const ids = [...first.body.items, ...second.body.items].map((i: { id: string }) => i.id);
    expect(new Set(ids).size).toBe(3);
  });

  it('相同 clientOpId 重复提交只产生一条记录', async () => {
    const { agent, db } = await makeApp();
    const a = agent();
    await signup(a, 'idem@example.com');
    const first = await create(a, 'same-op-id', '幂等任务').expect(201);
    const second = await create(a, 'same-op-id', '幂等任务').expect(200);
    expect(second.body.status).toBe('deduped');
    expect(second.body.item.id).toBe(first.body.item.id);
    const rows = db.select().from(tasks).all();
    expect(rows).toHaveLength(1);
  });

  it('软删除参与增量同步，deleted 标记为 true', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await signup(a, 'soft@example.com');
    const created = await create(a, 'op-soft', '待删除').expect(201);
    const id = created.body.item.id as string;
    await a.delete(`${base}/tasks/${id}`).send({ clientOpId: 'op-soft-del' }).expect(200);

    const sync = await a.get(`${base}/sync`).expect(200);
    const item = sync.body.items.find((i: { id: string }) => i.id === id);
    expect(item.deleted).toBe(true);
    expect(item.data.title).toBe('待删除');
  });

  it('A 修改/删除 B 的任务 id 一律 404', async () => {
    const { agent } = await makeApp();
    const a = agent();
    const b = agent();
    await signup(a, 'owner-a@example.com');
    await signup(b, 'owner-b@example.com');
    const created = await create(b, 'op-owner', 'B 的任务').expect(201);
    const id = created.body.item.id as string;

    await a
      .patch(`${base}/tasks/${id}`)
      .send({ clientOpId: 'op-attack', base: { updatedAt: '1970-01-01T00:00:00.000Z', values: {} }, fields: { title: '被篡改' } })
      .expect(404);
    await a.delete(`${base}/tasks/${id}`).send({ clientOpId: 'op-attack-del' }).expect(404);
    await b.get(`${base}/sync`).expect((r) => {
      const item = r.body.items.find((i: { id: string }) => i.id === id);
      expect(item.data.title).toBe('B 的任务');
      expect(item.deleted).toBe(false);
    });
  });

  it('不同字段并发修改自动字段级合并', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await signup(a, 'merge@example.com');
    const created = await create(a, 'op-merge', '原始标题').expect(201);
    const id = created.body.item.id as string;
    const snapshot = created.body.item;

    // 模拟另一端先改了 priority
    await a
      .patch(`${base}/tasks/${id}`)
      .send({
        clientOpId: 'op-merge-priority',
        base: { updatedAt: snapshot.updatedAt, values: { title: '原始标题', priority: 'medium' } },
        fields: { priority: 'high' },
      })
      .expect(200);
    const afterB = (await a.get(`${base}/sync`).expect(200)).body.items.find((i: { id: string }) => i.id === id);

    // 本端基于旧快照改 title，与 priority 无冲突
    const merged = await a
      .patch(`${base}/tasks/${id}`)
      .send({
        clientOpId: 'op-merge-title',
        base: { updatedAt: snapshot.updatedAt, values: { ...snapshot, priority: 'medium' } },
        fields: { title: '合并后的标题' },
      })
      .expect(200);
    expect(merged.body.status).toBe('ok');
    expect(merged.body.item.title).toBe('合并后的标题');
    expect(merged.body.item.priority).toBe('high');
    expect(afterB.data.priority).toBe('high');
  });

  it('同一字段并发修改返回 409 冲突，可手动选择版本', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await signup(a, 'conflict@example.com');
    const created = await create(a, 'op-conflict', '原始').expect(201);
    const id = created.body.item.id as string;
    const snapshot = created.body.item;

    await a
      .patch(`${base}/tasks/${id}`)
      .send({
        clientOpId: 'op-conflict-b',
        base: { updatedAt: snapshot.updatedAt, values: { title: '原始' } },
        fields: { title: '另一端改的' },
      })
      .expect(200);

    const conflict = await a
      .patch(`${base}/tasks/${id}`)
      .send({
        clientOpId: 'op-conflict-a',
        base: { updatedAt: snapshot.updatedAt, values: { title: '原始' } },
        fields: { title: '我这端改的' },
      })
      .expect(409);
    expect(conflict.body.status).toBe('conflict');
    expect(conflict.body.fields).toContain('title');
    expect(conflict.body.server.title).toBe('另一端改的');
    expect(conflict.body.client.title).toBe('我这端改的');

    await a
      .post(`${base}/sync/resolve`)
      .send({ entity: 'task', id, clientOpId: 'op-conflict-resolve', choice: 'server' })
      .expect(200);
    const sync = await a.get(`${base}/sync`).expect(200);
    const item = sync.body.items.find((i: { id: string }) => i.id === id);
    expect(item.data.title).toBe('另一端改的');
  });

  it('偏好跨端同步', async () => {
    const { agent } = await makeApp();
    const a = agent();
    await signup(a, 'prefs@example.com');
    const initial = await a.get(`${base}/preferences`).expect(200);
    expect(initial.body.data).toEqual({});

    await a
      .put(`${base}/preferences`)
      .send({
        clientOpId: 'op-pref-1',
        data: { theme: 'dark', density: 'compact' },
        base: { updatedAt: initial.body.updatedAt ?? '1970-01-01T00:00:00.000Z', values: {} },
      })
      .expect(200);
    const after = await a.get(`${base}/preferences`).expect(200);
    expect(after.body.data).toMatchObject({ theme: 'dark', density: 'compact' });

    const sync = await a.get(`${base}/sync`).expect(200);
    expect(sync.body.items.some((i: { entity: string }) => i.entity === 'preference')).toBe(true);
  });

  it('超过记录配额返回 429，不是 500', async () => {
    const { agent } = await makeApp({ MAX_RECORDS: '1' });
    const a = agent();
    await signup(a, 'quota@example.com');
    await create(a, 'op-quota-1', '第一条').expect(201);
    const res = await create(a, 'op-quota-2', '第二条').expect(429);
    expect(res.body.code).toBe('QUOTA_EXCEEDED');
  });
});
