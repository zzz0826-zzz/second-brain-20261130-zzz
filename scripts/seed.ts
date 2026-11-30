import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { hashPassword } from '../src/services/crypto';
import { invites, users } from '../src/db/schema';
import { eq, sql } from 'drizzle-orm';

const config = loadConfig();
const { db, sqlite } = createDb(config.DATABASE_URL);
applyMigrations(sqlite);

const codes = (process.env.SEED_INVITE_CODES ?? 'DEMO2026')
  .split(',')
  .map((c) => c.trim())
  .filter(Boolean);
for (const code of codes) {
  const exists = db.select().from(invites).where(eq(invites.code, code)).get();
  if (exists) {
    console.log(`邀请码已存在: ${code}`);
    continue;
  }
  db.insert(invites)
    .values({ code, maxUses: 100, uses: 0, createdAt: new Date().toISOString(), usedAt: null, usedBy: null })
    .run();
  console.log(`已创建邀请码: ${code}`);
}

if (process.env.SEED_DEMO_USER === '1') {
  const email = (process.env.SEED_DEMO_EMAIL ?? 'demo@example.com').toLowerCase();
  const password = process.env.SEED_DEMO_PASSWORD ?? 'Demo12345';
  const existing = db.select().from(users).where(sql`lower(${users.email}) = ${email}`).get();
  if (!existing) {
    const now = new Date().toISOString();
    db.insert(users)
      .values({
        id: crypto.randomUUID(),
        email,
        nickname: '演示用户',
        passwordHash: await hashPassword(password, config),
        status: 'active',
        deleteRequestedAt: null,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    console.log(`已创建演示用户: ${email} / ${password}`);
  } else {
    console.log(`演示用户已存在: ${email}`);
  }
}
sqlite.close();
