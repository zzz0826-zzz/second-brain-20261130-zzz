import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';

const backupFile = process.argv[2];
if (!backupFile) {
  console.error('用法: npm run restore -- <备份文件路径>');
  process.exit(1);
}
const source = path.resolve(backupFile);
if (!fs.existsSync(source)) throw new Error(`备份文件不存在: ${source}`);

const config = loadConfig();
if (config.DB_DRIVER === 'postgres') {
  if (!config.PG_DATABASE_URL) throw new Error('缺少 PG_DATABASE_URL');
  execFileSync('psql', ['--set', 'ON_ERROR_STOP=1', '--file', source, config.PG_DATABASE_URL], {
    stdio: 'inherit',
  });
  console.log('PostgreSQL 恢复完成');
} else {
  const target = path.resolve(config.DATABASE_URL);
  const safe = path.resolve(`backups/pre-restore-${Date.now()}.db`);
  fs.mkdirSync(path.dirname(safe), { recursive: true });
  if (fs.existsSync(target)) {
    const { sqlite } = createDb(config.DATABASE_URL);
    await sqlite.backup(safe);
    sqlite.close();
    console.log(`恢复前已备份当前库: ${safe}`);
  }
  fs.copyFileSync(source, target);
  for (const suffix of ['-wal', '-shm']) {
    const side = `${target}${suffix}`;
    if (fs.existsSync(side)) fs.unlinkSync(side);
  }
  console.log(`SQLite 恢复完成: ${target}`);
}
