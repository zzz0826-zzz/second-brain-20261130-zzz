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

const DAY = '2026-11-30';
const op = (n: number) => `s5-${Date.now()}-${n}`;

const CUSTOM = {
  preset: 'custom', primary: '#123456', accent: '#abcdef', bg: '#0a0a0a',
  bgStyle: 'grid', radius: 20, shadow: 3, saturation: 120, fontFamily: 'mono',
  fontSize: 110, lineHeight: 1.8, density: 'spacious', mode: 'dark',
  motion: false, highContrast: true,
};

describe('S5 主题实验室与通知中心', () => {
  it('预设 ≥6 套，主题读取默认、可保存并反映到同步流', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-theme-a@example.com');

    const presets = await a.get('/api/v1/theme/presets').expect(200);
    expect(presets.body.items.length).toBeGreaterThanOrEqual(6);
    for (const p of presets.body.items) {
      expect(p.theme).toMatchObject({ primary: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
    }

    const initial = await a.get('/api/v1/theme').expect(200);
    expect(initial.body.theme.preset).toBe('aurora');

    await a.put('/api/v1/theme').send({ clientOpId: op(1), theme: CUSTOM }).expect(200);
    const after = await a.get('/api/v1/theme').expect(200);
    expect(after.body.theme).toMatchObject(CUSTOM);

    // 主题写入偏好实体，另一端通过 /sync 拉到后即可套用
    const sync = await a.get('/api/v1/sync').expect(200);
    const pref = sync.body.items.find((i: any) => i.entity === 'preference');
    expect(pref).toBeTruthy();
    expect(pref.data.data).toContain('"preset":"custom"');
    expect(JSON.stringify(sync.body.items)).not.toContain('"userId"');
  });

  it('主题按用户隔离，非法字段被 zod strict 拒绝', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-theme-b@example.com');
    const b = await user(agent(), 's5-theme-c@example.com');

    await a.put('/api/v1/theme').send({ clientOpId: op(2), theme: CUSTOM }).expect(200);
    const bTheme = await b.get('/api/v1/theme').expect(200);
    expect(bTheme.body.theme.preset).toBe('aurora');

    await b.put('/api/v1/theme').send({
      clientOpId: op(3), theme: { ...CUSTOM, primary: 'red; background:url(evil)' },
    }).expect(400);
    await b.put('/api/v1/theme').send({
      clientOpId: op(4), theme: { ...CUSTOM, fontSize: 999 },
    }).expect(400);
    await b.put('/api/v1/theme').send({
      clientOpId: op(5), theme: { ...CUSTOM, injected: 'x' },
    }).expect(400);
    await b.put('/api/v1/theme').send({
      clientOpId: op(6), theme: { ...CUSTOM, userId: 'other' },
    }).expect(400);
  });

  it('主题配置可导出导入，导入到新账号后一致', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-export-a@example.com');
    const b = await user(agent(), 's5-export-b@example.com');

    await a.put('/api/v1/theme').send({ clientOpId: op(7), theme: CUSTOM }).expect(200);
    const exported = await a.get('/api/v1/theme/export').expect(200);
    expect(exported.body.version).toBe(1);
    expect(exported.body.kind).toBe('theme');
    expect(exported.body.theme).toMatchObject(CUSTOM);

    await b.post('/api/v1/theme/import').send(exported.body).expect(200);
    const imported = await b.get('/api/v1/theme').expect(200);
    expect(imported.body.theme).toMatchObject(CUSTOM);
    await b.post('/api/v1/theme/import').send({ ...exported.body, theme: { ...CUSTOM, radius: 999 } }).expect(400);
  });

  it('通知中心按用户隔离，欢迎通知幂等，未读计数正确', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-notify-a@example.com');
    const b = await user(agent(), 's5-notify-b@example.com');

    const first = await a.get('/api/v1/notification-center').expect(200);
    expect(first.body.unread).toBe(1);
    expect(first.body.items[0].title).toContain('欢迎回来');
    expect(first.body.items[0]).not.toHaveProperty('userId');

    const second = await a.get('/api/v1/notification-center').expect(200);
    expect(second.body.items).toHaveLength(1);

    const bCenter = await b.get('/api/v1/notification-center').expect(200);
    expect(bCenter.body.items).toHaveLength(1);
    expect(JSON.stringify(second.body.items)).not.toContain('s5-notify-b');

    await b.post('/api/v1/notifications').send({
      clientOpId: op(8), type: 'system', payload: JSON.stringify({ title: 'B 私有通知', body: '' }),
    }).expect(201);
    expect(JSON.stringify((await a.get('/api/v1/notification-center').expect(200)).body.items))
      .not.toContain('B 私有通知');
  });

  it('到期任务只给本人生成提醒，重复扫描幂等', async () => {
    const { agent } = await makeApp();
    const a = await user(agent(), 's5-due-a@example.com');
    const b = await user(agent(), 's5-due-b@example.com');

    await a.post('/api/v1/tasks').send({ clientOpId: op(9), title: '交周报', dueDate: DAY }).expect(201);
    await a.post('/api/v1/tasks').send({ clientOpId: op(10), title: '已完成', dueDate: DAY, status: 'done' }).expect(201);
    await b.post('/api/v1/tasks').send({ clientOpId: op(11), title: 'B 的任务', dueDate: DAY }).expect(201);

    const first = await a.post('/api/v1/notifications/scan').send({ date: DAY }).expect(200);
    expect(first.body.created).toBe(1);
    const second = await a.post('/api/v1/notifications/scan').send({ date: DAY }).expect(200);
    expect(second.body.created).toBe(0);

    const center = await a.get('/api/v1/notification-center').expect(200);
    const due = center.body.items.filter((n: any) => n.type === 'due');
    expect(due).toHaveLength(1);
    expect(due[0].body).toContain('交周报');
    expect(JSON.stringify(center.body.items)).not.toContain('B 的任务');

    await a.post('/api/v1/notifications/scan').send({ date: '2026-11-31' }).expect(400);
  });
});
