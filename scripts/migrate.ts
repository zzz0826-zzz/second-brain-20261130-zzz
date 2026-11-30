import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

const config = loadConfig();
const { sqlite } = createDb(config.DATABASE_URL);
const applied = applyMigrations(sqlite);
console.log(applied.length ? `已应用迁移: ${applied.join(', ')}` : '无新迁移');
sqlite.close();
