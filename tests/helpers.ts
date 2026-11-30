import request from 'supertest';
import type { Config } from '../src/config';
import { loadConfig } from '../src/config';
import { buildApp } from '../src/app';
import { createDb } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    PUBLIC_ORIGIN: 'http://localhost:3000',
    SESSION_SECRET: 'unit-test-secret-with-more-than-thirty-two-characters',
    DATABASE_URL: ':memory:',
    ...overrides,
  });
}

export async function makeApp(overrides: Record<string, string> = {}) {
  const config = testConfig(overrides);
  const { db, sqlite } = createDb(config.DATABASE_URL);
  applyMigrations(sqlite);
  const app = await buildApp({ config, db, withStatic: false });
  await app.ready();
  return { app, db, sqlite, config, agent: () => request.agent(app.server) };
}

export const validPassword = 'Testpass123';
