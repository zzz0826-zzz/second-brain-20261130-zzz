/**
 * S6 性能门禁：1000 条任务下测量 /sync 与 /tasks 响应时间，并验证同步索引被命中。
 * 全程内存库、无外部服务：npm run perf
 */
import request from 'supertest';
import { loadConfig } from '../src/config';
import { buildApp } from '../src/app';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { sessions, tasks, users } from '../src/db/schema';
import { sha256, newId, newToken } from '../src/services/crypto';

const config = loadConfig({
  NODE_ENV: 'test',
  PORT: '3000',
  PUBLIC_ORIGIN: 'http://localhost:3000',
  SESSION_SECRET: 'perf-test-secret-with-more-than-thirty-two-chars',
  DATABASE_URL: ':memory:',
});
const { db, sqlite } = createDb(config.DATABASE_URL);
applyMigrations(sqlite);

const userId = newId();
const now = Date.now();
const createdAt = new Date(now).toISOString();
db.insert(users).values({
  id: userId, email: 'perf@example.com', nickname: '压测', passwordHash: 'not-used', status: 'active',
  deleteRequestedAt: null, deletedAt: null, createdAt, updatedAt: createdAt,
}).run();
const token = newToken();
db.insert(sessions).values({
  id: newId(), userId, tokenHash: sha256(token), device: 'perf', userAgent: null, ip: '127.0.0.1',
  createdAt, lastSeenAt: createdAt,
  expiresAt: new Date(now + 86400000).toISOString(), revokedAt: null,
}).run();

// 造 1000 条：更新时间错开，覆盖游标分页的实际形态
const N = 1000;
const t0 = performance.now();
db.transaction((tx) => {
  for (let i = 0; i < N; i++) {
    const stamp = new Date(now - (N - i) * 1000).toISOString();
    tx.insert(tasks).values({
      id: newId(), userId, title: `压测任务 ${i + 1}`, status: 'todo', priority: 'medium',
      dueDate: null, note: null, projectId: null, parentId: null, sortOrder: i, recurrence: null,
      completedAt: null, createdAt: stamp, updatedAt: stamp, deletedAt: null, rev: 1,
      clientOpId: `perf-${i}`,
    }).run();
  }
});
const insertMs = performance.now() - t0;

const app = await buildApp({ config, db, withStatic: false });
await app.ready();
const cookie = `wb_session=${token}`;

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    min: +sorted[0]!.toFixed(2),
    avg: +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2),
    p95: +sorted[Math.floor(sorted.length * 0.95)]!.toFixed(2),
    max: +sorted[sorted.length - 1]!.toFixed(2),
  };
}

const syncTimes: number[] = [];
for (let i = 0; i < 20; i++) {
  const start = performance.now();
  const res = await request(app.server).get('/api/v1/sync?limit=100').set('Cookie', cookie);
  syncTimes.push(performance.now() - start);
  if (res.status !== 200 || !Array.isArray(res.body.items)) throw new Error(`/sync 失败: ${res.status}`);
}
const listTimes: number[] = [];
for (let i = 0; i < 10; i++) {
  const start = performance.now();
  const res = await request(app.server).get('/api/v1/tasks').set('Cookie', cookie);
  listTimes.push(performance.now() - start);
  if (res.status !== 200 || (res.body.items?.length ?? 0) !== N) throw new Error(`/tasks 失败: ${res.status}`);
}

const plan = sqlite.prepare(
  `EXPLAIN QUERY PLAN SELECT id, title FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at, id LIMIT 100`
).all(userId) as { detail: string }[];
const usesIndex = plan.some((row) => row.detail.includes('tasks_sync_idx'));

const report = {
  records: N,
  insertMs: +insertMs.toFixed(2),
  sync100: stats(syncTimes),
  listAll: stats(listTimes),
  queryPlan: plan.map((r) => r.detail),
  usesIndex,
};
console.log(JSON.stringify(report, null, 2));
await app.close();
sqlite.close();
if (!usesIndex) {
  console.error('性能门禁失败：同步查询未命中 tasks_sync_idx');
  process.exitCode = 1;
}
