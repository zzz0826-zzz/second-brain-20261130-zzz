import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import { makeApp, validPassword } from './helpers';

const opened: WebSocket[] = [];
let running: FastifyInstance | null = null;

afterEach(async () => {
  for (const ws of opened) ws.close();
  opened.length = 0;
  if (running) await running.close();
  running = null;
});

async function setup(app: FastifyInstance, agent: ReturnType<Awaited<ReturnType<typeof makeApp>>['agent']>, email: string) {
  const res = await agent
    .post('/api/v1/auth/register')
    .send({ email, nickname: email.split('@')[0], password: validPassword })
    .expect(201);
  await app.listen({ port: 0, host: '127.0.0.1' });
  running = app;
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const cookie = String(res.headers['set-cookie']).split(';')[0];
  return { url: `ws://127.0.0.1:${port}/ws`, cookie };
}

function connect(url: string, cookie?: string): WebSocket {
  const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : undefined);
  opened.push(ws);
  return ws;
}

function nextMessage(ws: WebSocket): Promise<{ type: string; payload: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待消息超时')), 3000);
    ws.once('message', (data) => {
      clearTimeout(timer);
      resolve(JSON.parse(data.toString()));
    });
  });
}

function waitForChange(ws: WebSocket): Promise<{ payload: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('未收到 change 广播')), 3000);
    const handler = (data: WebSocket.RawData) => {
      const msg = JSON.parse(data.toString()) as { type: string; payload: Record<string, unknown> };
      if (msg.type === 'change') {
        clearTimeout(timer);
        ws.off('message', handler);
        resolve(msg);
      }
    };
    ws.on('message', handler);
  });
}

describe('WebSocket 鉴权与房间隔离 (S2)', () => {
  it('未认证连接被拒绝', async () => {
    const { app } = await makeApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    running = app;
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const url = `ws://127.0.0.1:${port}/ws`;
    const result = await new Promise<string>((resolve) => {
      const ws = new WebSocket(url);
      opened.push(ws);
      ws.on('unexpected-response', (_req, res) => resolve(String(res.statusCode)));
      ws.on('error', () => resolve('error'));
      setTimeout(() => resolve('timeout'), 3000);
    });
    expect(['401', 'error']).toContain(result);
  });

  it('同一用户另一设备写入后收到 change 广播', async () => {
    const { app, agent } = await makeApp();
    const { url, cookie } = await setup(app, agent(), 'ws-a@example.com');

    const ws = connect(url, cookie);
    const readyPromise = nextMessage(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const ready = await readyPromise;
    expect(ready.type).toBe('ready');

    const changePromise = waitForChange(ws);
    // 另一个 agent 登录同一账号，模拟另一端写入
    const other = agent();
    await other.post('/api/v1/auth/login').send({ email: 'ws-a@example.com', password: validPassword }).expect(200);
    await other.post('/api/v1/tasks').send({ clientOpId: 'op-ws-1', title: '远端写入' }).expect(201);
    const change = await changePromise;
    expect(change.payload.entity).toBe('task');
    expect(change.payload.action).toBe('create');
  });

  it('A 的连接不会收到 B 的变更广播', async () => {
    const { app, agent } = await makeApp();
    const b = agent();
    const { url, cookie } = await setup(app, agent(), 'ws-isolate-a@example.com');
    await b
      .post('/api/v1/auth/register')
      .send({ email: 'ws-isolate-b@example.com', nickname: 'b', password: validPassword })
      .expect(201);

    const ws = connect(url, cookie);
    const readyPromise = nextMessage(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    await readyPromise;

    let received = false;
    ws.on('message', (data) => {
      if (JSON.parse(data.toString()).type === 'change') received = true;
    });
    await b.post('/api/v1/tasks').send({ clientOpId: 'op-ws-other', title: 'B 的私有任务' }).expect(201);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(received).toBe(false);
  });
});
