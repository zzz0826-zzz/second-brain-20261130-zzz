import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';

const body = (tag: string) => ({
  email: `lan-${tag}-${Date.now()}@example.com`,
  nickname: 'LAN 测试',
  password: 'Valid12345',
});

function cookieOf(res: { headers: Record<string, unknown> }): string {
  return String(res.headers['set-cookie'] ?? '');
}

describe('局域网模式的 Secure Cookie 护栏', () => {
  it('LAN 模式下私网 TCP 对端才去掉 Secure，但 HttpOnly/SameSite 不变', async () => {
    const { app } = await makeApp({
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: 'https://example.com',
      LAN_MODE: 'true',
      FORCE_HTTPS: 'false',
      TRUST_PROXY: 'false',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: body('private'),
      remoteAddress: '192.168.1.20',
    });
    expect(res.statusCode).toBe(201);
    const cookie = cookieOf(res);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).not.toMatch(/;\s*Secure/i);
    await app.close();
  });

  it('LAN 模式下公网 TCP 对端仍然下发 Secure Cookie', async () => {
    const { app } = await makeApp({
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: 'https://example.com',
      LAN_MODE: 'true',
      FORCE_HTTPS: 'false',
      TRUST_PROXY: 'false',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: body('public'),
      remoteAddress: '203.0.113.7',
    });
    expect(res.statusCode).toBe(201);
    expect(cookieOf(res)).toMatch(/;\s*Secure/i);
    await app.close();
  });

  it('伪造 X-Forwarded-For / X-Real-IP 不能把公网请求变成私网', async () => {
    const { app } = await makeApp({
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: 'https://example.com',
      LAN_MODE: 'true',
      FORCE_HTTPS: 'false',
      TRUST_PROXY: 'true',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: body('spoof'),
      remoteAddress: '203.0.113.8',
      headers: { 'x-forwarded-for': '192.168.1.20', 'x-real-ip': '10.0.0.1' },
    });
    expect(res.statusCode).toBe(201);
    expect(cookieOf(res)).toMatch(/;\s*Secure/i);
    await app.close();
  });

  it('非 LAN 模式下私网对端也保持 Secure', async () => {
    const { app } = await makeApp({
      NODE_ENV: 'production',
      PUBLIC_ORIGIN: 'https://example.com',
      LAN_MODE: 'false',
      FORCE_HTTPS: 'false',
      TRUST_PROXY: 'false',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: body('off'),
      remoteAddress: '127.0.0.1',
    });
    expect(res.statusCode).toBe(201);
    expect(cookieOf(res)).toMatch(/;\s*Secure/i);
    await app.close();
  });
});
