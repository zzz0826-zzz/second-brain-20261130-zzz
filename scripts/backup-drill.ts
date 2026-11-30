import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { notes, tasks } from '../src/db/schema';

/** 真实演练：在独立 drill 库写入已知数据 -> npm run backup -> npm run restore -> 逐字段比对。 */
const rel = process.env.DRILL_DB ?? './data/drill.db';
const target = path.resolve(rel);
for (const suffix of ['', '-wal', '-shm']) {
  const f = `${target}${suffix}`;
  if (fs.existsSync(f)) fs.unlinkSync(f);
}
fs.mkdirSync(path.dirname(target), { recursive: true });

const now = new Date().toISOString();
const { db, sqlite } = createDb(rel);
applyMigrations(sqlite);
db.insert(tasks).values([
  { id: 'drill-t1', userId: 'drill-user', title: '备份一致性任务 A', status: 'done', priority: 'high', note: '第一行', createdAt: now, updatedAt: now, clientOpId: 'drill-op-1' },
  { id: 'drill-t2', userId: 'drill-user', title: '备份一致性任务 B', status: 'todo', priority: 'low', createdAt: now, updatedAt: now, clientOpId: 'drill-op-2' },
]).run();
db.insert(notes).values([
  { id: 'drill-n1', userId: 'drill-user', title: '备份一致性笔记', content: '内容含中文与标点：，。！', category: '想法', createdAt: now, updatedAt: now, clientOpId: 'drill-op-3' },
]).run();

function fingerprint() {
  return JSON.stringify({
    tasks: db.select().from(tasks).where(eq(tasks.userId, 'drill-user')).all(),
    notes: db.select().from(notes).where(eq(notes.userId, 'drill-user')).all(),
  });
}
const before = fingerprint();
sqlite.close();

const env = { ...process.env, DATABASE_URL: rel, BACKUP_KEEP: process.env.BACKUP_KEEP ?? '7' };
const npmCli = process.env.npm_execpath ?? '';
const npmArgs = npmCli.endsWith('.js') || npmCli.endsWith('.cjs')
  ? [process.execPath, npmCli]
  : [process.platform === 'win32' ? 'npm.cmd' : 'npm'];
const runNpm = (args: string[]) => execFileSync(npmArgs[0]!, [...npmArgs.slice(1), ...args], {
  env,
  encoding: 'utf8',
  shell: process.platform === 'win32' && !npmCli,
});
const backupOut = runNpm(['run', 'backup']);
const match = backupOut.match(/备份完成: (.+)/);
if (!match?.[1]) throw new Error(`无法从备份输出解析文件路径：${backupOut}`);
const backupFile = match[1].trim();
console.log(runNpm(['run', 'restore', '--', backupFile]));

const reopened = createDb(rel);
const after = JSON.stringify({
  tasks: reopened.db.select().from(tasks).where(eq(tasks.userId, 'drill-user')).all(),
  notes: reopened.db.select().from(notes).where(eq(notes.userId, 'drill-user')).all(),
});
reopened.sqlite.close();

if (before !== after) {
  console.error('❌ 备份恢复演练失败：恢复前后数据不一致');
  console.error('before=', before);
  console.error('after =', after);
  process.exit(1);
}
console.log('✅ 备份恢复演练通过：2 条任务 + 1 条笔记逐字段一致');
console.log(`   备份文件：${backupFile}`);
