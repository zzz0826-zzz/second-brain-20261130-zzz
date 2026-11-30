import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPrivateAddress } from '../src/services/network';
import { runDoctor } from '../src/services/doctor';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const goodEnv = {
  NODE_ENV: 'development',
  PORT: '3000',
  PUBLIC_ORIGIN: 'http://localhost:3000',
  SESSION_SECRET: 'doctor-test-secret-with-more-than-thirty-two-chars',
  DATABASE_URL: './data/app.db',
  INVITE_ONLY: 'true',
};

describe('doctor 上线体检', () => {
  it('私网判定覆盖要求的网段，公网地址不算私网', () => {
    for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.1.1', '127.0.0.1', '169.254.1.1', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:192.168.2.3']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:db8::1', 'not-an-ip']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('占位 SESSION_SECRET 是 FAIL，不是 PASS', async () => {
    const report = await runDoctor({ root, env: { ...goodEnv, SESSION_SECRET: 'replace-me-with-a-random-string-of-at-least-32-chars' } });
    expect(report.results.find((r) => r.id === 'secret')?.status).toBe('FAIL');
    expect(report.ok).toBe(false);
  });

  it('短 SESSION_SECRET 是 FAIL', async () => {
    const report = await runDoctor({ root, env: { ...goodEnv, SESSION_SECRET: 'too-short' } });
    expect(report.results.find((r) => r.id === 'secret')?.status).toBe('FAIL');
  });

  it('本地 http origin 是 WARN，不会被误标成 PASS', async () => {
    const report = await runDoctor({ root, env: goodEnv });
    expect(report.results.find((r) => r.id === 'origin')?.status).toBe('WARN');
    expect(report.warn).toBeGreaterThan(0);
  });

  it('生产环境 PUBLIC_ORIGIN 仍是 localhost 是 FAIL', async () => {
    const report = await runDoctor({ root, deploy: true, env: { ...goodEnv, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://localhost:3000' } });
    expect(report.results.find((r) => r.id === 'origin')?.status).toBe('FAIL');
    expect(report.ok).toBe(false);
  });

  it('数据库文件不存在或迁移未应用是 FAIL', async () => {
    const missing = await runDoctor({ root, env: { ...goodEnv, DATABASE_URL: './data/definitely-missing-doctor.db' } });
    expect(missing.results.find((r) => r.id === 'db')?.status).toBe('FAIL');
  });

  it('dist 未构建时 SW 检查是 FAIL', async () => {
    const report = await runDoctor({ root: path.resolve(root, 'docs'), env: { ...goodEnv, DATABASE_URL: ':memory:' } });
    expect(report.results.find((r) => r.id === 'dist')?.status).toBe('FAIL');
  });

  it('80/443 本地模式标 WARN，部署模式无法解析域名标 FAIL', async () => {
    const local = await runDoctor({ root, env: goodEnv });
    expect(local.results.find((r) => r.id === 'port-acme')?.status).toBe('WARN');
    const deploy = await runDoctor({ root, deploy: true, env: { ...goodEnv, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://doctor.invalid', DOMAIN: 'doctor.invalid' } });
    expect(['FAIL', 'WARN']).toContain(deploy.results.find((r) => r.id === 'port-acme')?.status);
    expect(deploy.results.find((r) => r.id === 'public')?.status).toBe('FAIL');
  });

  it('邀请码关闭是 WARN 而非 PASS', async () => {
    const report = await runDoctor({ root, env: { ...goodEnv, INVITE_ONLY: 'false' } });
    expect(report.results.find((r) => r.id === 'invite')?.status).toBe('WARN');
  });
});
