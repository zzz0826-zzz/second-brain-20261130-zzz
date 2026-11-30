import { describe, expect, it } from 'vitest';
import { makeApp, validPassword } from './helpers';

type Agent = ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>;

async function user(agent: Agent, email: string): Promise<Agent> {
  const res = await agent
    .post('/api/v1/auth/register')
    .send({ email, nickname: email.split('@')[0], password: validPassword });
  expect(res.status).toBe(201);
  return agent;
}

const op = (n: number) => `s5-layout-${Date.now()}-${n}`;
const MODULES = ['account', 'capture', 'sync', 'today', 'tasks', 'sessions', 'security', 'data'];
const CUSTOM = {
  order: ['data', 'capture', 'today', 'account', 'tasks', 'sessions', 'security', 'sync'],
  hidden: ['security', 'sessions'],
};

describe('S5 布局编辑器', () => {
  it('模块清单完整，默认布局可读，保存后反映到同步流', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-layout-a@example.com');

    const modules = await a.get('/api/v1/layout/modules').expect(200);
    expect(modules.body.items.map((m: any) => m.id)).toEqual(MODULES);

    const initial = await a.get('/api/v1/layout').expect(200);
    expect(initial.body.layout.order).toEqual(MODULES);
    expect(initial.body.layout.hidden).toEqual([]);

    await a.put('/api/v1/layout').send({ clientOpId: op(1), layout: CUSTOM }).expect(200);
    const after = await a.get('/api/v1/layout').expect(200);
    expect(after.body.layout).toEqual(CUSTOM);

    const sync = await a.get('/api/v1/sync').expect(200);
    const pref = sync.body.items.find((i: any) => i.entity === 'preference');
    expect(pref).toBeTruthy();
    expect(JSON.parse(pref.data.data).layout).toEqual(CUSTOM);
    expect(JSON.stringify(sync.body.items)).not.toContain('"userId"');
  });

  it('布局按用户隔离，非法 order/hidden 被 zod strict 拒绝', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-layout-b@example.com');
    const b = await user(agent(), 's5-layout-c@example.com');

    await a.put('/api/v1/layout').send({ clientOpId: op(2), layout: CUSTOM }).expect(200);
    expect((await b.get('/api/v1/layout').expect(200)).body.layout.order).toEqual(MODULES);

    await b.put('/api/v1/layout').send({ clientOpId: op(3), layout: { ...CUSTOM, order: MODULES.slice(0, 3) } }).expect(400);
    await b.put('/api/v1/layout').send({ clientOpId: op(4), layout: { ...CUSTOM, order: [...MODULES.slice(0, 7), 'evil'] } }).expect(400);
    await b.put('/api/v1/layout').send({ clientOpId: op(5), layout: { ...CUSTOM, hidden: ['account', 'account'] } }).expect(400);
    await b.put('/api/v1/layout').send({ clientOpId: op(6), layout: { ...CUSTOM, injected: 'x' } }).expect(400);
    await b.put('/api/v1/layout').send({ clientOpId: op(7), layout: { ...CUSTOM, userId: 'other' } }).expect(400);
  });

  it('布局与主题共存，写入其一不覆盖另一', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-layout-d@example.com');

    const theme = {
      preset: 'custom', primary: '#123456', accent: '#abcdef', bg: '#0a0a0a',
      bgStyle: 'solid', radius: 12, shadow: 2, saturation: 100, fontFamily: 'system',
      fontSize: 100, lineHeight: 1.6, density: 'cozy', mode: 'light', motion: true, highContrast: false,
    };
    await a.put('/api/v1/theme').send({ clientOpId: op(8), theme }).expect(200);
    await a.put('/api/v1/layout').send({ clientOpId: op(9), layout: CUSTOM }).expect(200);
    expect((await a.get('/api/v1/theme').expect(200)).body.theme.preset).toBe('custom');
    expect((await a.get('/api/v1/layout').expect(200)).body.layout).toEqual(CUSTOM);
  });

  it('布局配置可导出导入，导入到新账号后一致', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-layout-e@example.com');
    const b = await user(agent(), 's5-layout-f@example.com');

    await a.put('/api/v1/layout').send({ clientOpId: op(10), layout: CUSTOM }).expect(200);
    const exported = await a.get('/api/v1/layout/export').expect(200);
    expect(exported.body.kind).toBe('layout');
    expect(exported.body.layout).toEqual(CUSTOM);

    await b.post('/api/v1/layout/import').send(exported.body).expect(200);
    expect((await b.get('/api/v1/layout').expect(200)).body.layout).toEqual(CUSTOM);
    await b.post('/api/v1/layout/import').send({ ...exported.body, layout: { ...CUSTOM, hidden: ['evil'] } }).expect(400);
  });
});
