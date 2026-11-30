import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';
import { countLegacy, importLegacy, type LegacyPayload } from '../scripts/import-legacy';
import { tasks, notes } from '../src/db/schema';
import { eq } from 'drizzle-orm';

const payload: LegacyPayload = {
  tasks: [
    { 任务名称: '旧任务A', 状态: '已完成', 优先级: '高', 计划日期: '2026-11-20T00:00:00.000Z', 备注: '来自旧表' },
    { 任务名称: '旧任务B', 状态: '进行中', 优先级: '中' },
    { 任务名称: '' },
  ],
  memos: [
    { 名称: '旧记忆', 内容: '第一条', 分类: '想法', 记录日期: '2026-11-18' },
    { 名称: '未知分类', 内容: '第二条', 分类: '奇怪分类' },
  ],
};

describe('旧平台表一次性导入', () => {
  it('dry-run 只统计不写库，正式导入映射字段且幂等', async () => {
    const { db } = await makeApp();
    const userId = 'import-user';
    expect(countLegacy(payload)).toEqual({ tasks: 3, memos: 2, total: 5 });

    const dry = importLegacy(db, userId, payload, { dryRun: true });
    expect(dry.tasks + dry.memos).toBe(0);
    expect(db.select().from(tasks).where(eq(tasks.userId, userId)).all()).toHaveLength(0);

    const first = importLegacy(db, userId, payload);
    expect(first.tasks).toBe(2);
    expect(first.memos).toBe(2);
    expect(first.skipped).toBe(1);

    const rows = db.select().from(tasks).where(eq(tasks.userId, userId)).all();
    const a = rows.find((r) => r.title === '旧任务A')!;
    expect(a.status).toBe('done');
    expect(a.priority).toBe('high');
    expect(a.dueDate).toBe('2026-11-20');
    expect(a.note).toBe('来自旧表');

    const noteRows = db.select().from(notes).where(eq(notes.userId, userId)).all();
    expect(noteRows.find((n) => n.title === '旧记忆')?.category).toBe('想法');
    expect(noteRows.find((n) => n.title === '未知分类')?.category).toBe('其他');

    const second = importLegacy(db, userId, payload);
    expect(second.deduped).toBe(4);
    expect(second.tasks + second.memos).toBe(0);
    expect(db.select().from(tasks).where(eq(tasks.userId, userId)).all()).toHaveLength(2);
  });
});
