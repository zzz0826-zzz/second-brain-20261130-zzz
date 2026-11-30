/**
 * 旧平台资料库表 → 新系统的一次性导入。
 *
 * 用法：
 *   npx tsx scripts/import-legacy.ts --file legacy.json --dry-run
 *   npx tsx scripts/import-legacy.ts --file legacy.json --email me@example.com
 *
 * JSON 格式（字段名兼容旧平台中文名与英文名）：
 * {
 *   "tasks": [{ "任务名称": "交方案", "状态": "待办", "优先级": "高", "计划日期": "2026-11-30", "备注": "" }],
 *   "memos": [{ "名称": "想法", "内容": "...", "分类": "想法", "记录日期": "2026-11-30" }]
 * }
 *
 * 导入走 sync.writeEntity，clientOpId 固定为 legacy-<类型>-<序号>，重复执行不会重复写入。
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import 'dotenv/config';
import { eq } from 'drizzle-orm';
import type { AppDb } from '../src/db/client';
import { createDb } from '../src/db/client';
import { users } from '../src/db/schema';
import { loadConfig } from '../src/config';
import * as sync from '../src/services/sync';

export interface LegacyPayload {
  tasks?: Array<Record<string, unknown>>;
  memos?: Array<Record<string, unknown>>;
}

export interface ImportResult {
  tasks: number;
  memos: number;
  deduped: number;
  skipped: number;
  tagLinks: number;
}

const STATUS: Record<string, string> = {
  待办: 'todo', 进行中: 'doing', 已完成: 'done',
  todo: 'todo', doing: 'doing', done: 'done',
};
const PRIORITY: Record<string, string> = {
  高: 'high', 中: 'medium', 低: 'low',
  high: 'high', medium: 'medium', low: 'low',
};
const CATEGORY = ['想法', '备忘', '偏好', '其他'];

function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null) return row[k];
  return null;
}

function text(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  return String(value).slice(0, max);
}

function day(value: unknown): string | null {
  if (!value) return null;
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** 只统计条数，不写库。 */
export function countLegacy(payload: LegacyPayload): { tasks: number; memos: number; total: number } {
  const tasks = Array.isArray(payload.tasks) ? payload.tasks.length : 0;
  const memos = Array.isArray(payload.memos) ? payload.memos.length : 0;
  return { tasks, memos, total: tasks + memos };
}

export function importLegacy(
  db: AppDb,
  userId: string,
  payload: LegacyPayload,
  options: { dryRun?: boolean; opPrefix?: string } = {}
): ImportResult {
  const result: ImportResult = { tasks: 0, memos: 0, deduped: 0, skipped: 0, tagLinks: 0 };
  const prefix = options.opPrefix ?? 'legacy';

  if (!options.dryRun) {
    for (const [entity, rows] of [
      ['task', payload.tasks ?? []],
      ['note', payload.memos ?? []],
    ] as const) {
      const type = entity === 'task' ? 'task' : 'memo';
      rows.forEach((row, index) => {
        const clientOpId = `${prefix}-${type}-${index}`.slice(0, 128);
        const fields =
          entity === 'task'
            ? {
                title: text(pick(row, ['任务名称', 'title', 'name']), 300) ?? '',
                status: STATUS[String(pick(row, ['状态', 'status']) ?? '')] ?? 'todo',
                priority: PRIORITY[String(pick(row, ['优先级', 'priority']) ?? '')] ?? 'medium',
                dueDate: day(pick(row, ['计划日期', 'dueDate'])),
                note: text(pick(row, ['备注', 'note']), 5000),
              }
            : {
                title: text(pick(row, ['名称', 'title', 'name']), 300) ?? '',
                content: text(pick(row, ['内容', 'content']), 20000) ?? '',
                category: CATEGORY.includes(String(pick(row, ['分类', 'category'])))
                  ? String(pick(row, ['分类', 'category']))
                  : '其他',
                noteDate: day(pick(row, ['记录日期', 'noteDate', 'date'])),
              };
        if (!fields.title) {
          result.skipped++;
          return;
        }
        const written = sync.writeEntity(db, userId, {
          entity, op: 'create', clientOpId, fields,
        });
        if (written.status === 'deduped') result.deduped++;
        else if (entity === 'task') result.tasks++;
        else result.memos++;
      });
    }
  }
  return result;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main(): void {
  const file = arg('--file');
  const email = arg('--email');
  const dryRun = process.argv.includes('--dry-run');
  if (!file) {
    console.error('缺少 --file <legacy.json>');
    process.exit(1);
  }
  const payload = JSON.parse(fs.readFileSync(file, 'utf8')) as LegacyPayload;
  const count = countLegacy(payload);
  console.log(`待导入：任务 ${count.tasks} 条，记忆 ${count.memos} 条，合计 ${count.total} 条`);
  if (dryRun) {
    console.log('DRY_RUN：未写入数据库');
    return;
  }
  if (!email) {
    console.error('正式导入需要 --email <已注册账号邮箱>');
    process.exit(1);
  }
  const config = loadConfig();
  const { db } = createDb(config.DATABASE_URL);
  const user = db.select().from(users).where(eq(users.email, email)).get();
  if (!user) {
    console.error(`账号不存在：${email}`);
    process.exit(1);
  }
  const result = importLegacy(db, user.id, payload);
  console.log(`完成：任务 ${result.tasks} 条，记忆 ${result.memos} 条；幂等跳过 ${result.deduped} 条，无标题跳过 ${result.skipped} 条`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
