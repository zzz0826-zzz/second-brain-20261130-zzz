import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';

const config = loadConfig();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.mkdirSync('backups', { recursive: true });

if (config.DB_DRIVER === 'postgres') {
  if (!config.PG_DATABASE_URL) throw new Error('缺少 PG_DATABASE_URL');
  const out = path.resolve(`backups/postgres-${stamp}.sql`);
  execFileSync('pg_dump', ['--clean', '--if-exists', '--format=plain', '--file', out, config.PG_DATABASE_URL], {
    stdio: 'inherit',
  });
  console.log(`备份完成: ${out}`);
  prune('postgres-', '.sql');
} else {
  const source = path.resolve(config.DATABASE_URL);
  if (!fs.existsSync(source)) throw new Error(`数据库文件不存在: ${source}`);
  const out = path.resolve(`backups/sqlite-${stamp}.db`);
  const { sqlite } = createDb(config.DATABASE_URL);
  await sqlite.backup(out);
  sqlite.close();
  console.log(`备份完成: ${out}`);
  prune('sqlite-', '.db');
}

/** 按前缀保留最近 N 份，避免备份无限增长撑爆磁盘。 */
function prune(prefix: string, suffix: string): void {
  const keep = Math.max(1, Number(process.env.BACKUP_KEEP ?? 7));
  const files = fs.readdirSync('backups')
    .filter((f) => f.startsWith(prefix) && f.endsWith(suffix) && !f.startsWith('pre-restore-'))
    .sort()
    .reverse();
  for (const stale of files.slice(keep)) fs.unlinkSync(path.resolve('backups', stale));
  console.log(`备份保留策略：${prefix}*${suffix} 最近 ${keep} 份（已清理 ${Math.max(0, files.length - keep)} 份）`);
}
