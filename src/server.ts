import { loadConfig } from './config';
import { buildApp } from './app';
import { createDb } from './db/client';
import { applyMigrations } from './db/migrate';

const config = loadConfig();
const { db, sqlite } = createDb(config.DATABASE_URL);
const applied = applyMigrations(sqlite);
if (applied.length) console.info(`[migrate] 已应用: ${applied.join(', ')}`);

const app = await buildApp({ config, db, withStatic: true });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    sqlite.close();
    process.exit(0);
  });
}

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.error(err, '启动失败');
  process.exit(1);
}
