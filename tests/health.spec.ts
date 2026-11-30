import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';
import { appVersion } from '../src/version';

describe('healthz 与实例信息', () => {
  it('/healthz 返回数据库连通性与版本', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string; db: string; version: string };
    expect(body.status).toBe('ok');
    expect(body.db).toBe('ok');
    expect(body.version).toBe(appVersion());
    await app.close();
  });

  it('/api/v1/instance 暴露 LAN 模式且不返回用户数据', async () => {
    const { app } = await makeApp({ LAN_MODE: 'true' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/instance' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { mode: string; lan: boolean; version: string };
    expect(body).toMatchObject({ mode: 'lan', lan: true, version: appVersion() });
    expect(JSON.stringify(body)).not.toContain('user_id');
    await app.close();
  });
});
