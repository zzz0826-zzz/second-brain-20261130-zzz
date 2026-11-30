import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export interface ProbeItem {
  id: string;
  title: string;
  ok: boolean;
  detail: string;
}

export interface ProbeReport {
  local: ProbeItem[];
  public: ProbeItem[];
  ok: boolean;
}

interface FetchResult {
  status: number;
  body: string;
  certValidTo?: string;
}

function fetchText(url: string, timeoutMs = 5000): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.get(
      { host: parsed.hostname, port: parsed.port || undefined, path: parsed.pathname + parsed.search, rejectUnauthorized: true },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          const socket = res.socket as import('node:tls').TLSSocket | undefined;
          const cert = socket?.getPeerCertificate?.();
          resolve({
            status: res.statusCode ?? 0,
            body,
            certValidTo: cert && cert.valid_to ? String(cert.valid_to) : undefined,
          });
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('请求超时')));
    req.once('error', reject);
  });
}

/** 未带 Cookie 的 WS 握手：401 表示路由存在且鉴权生效，101 表示可升级，其余视为失败。 */
function wsHandshake(baseUrl: string, timeoutMs = 5000): Promise<ProbeItem> {
  return new Promise((resolve) => {
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      resolve({ id: 'ws', title: 'WS 握手可达', ok: false, detail: 'baseUrl 非法' });
      return;
    }
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request({
      host: url.hostname,
      port: url.port || undefined,
      path: '/ws',
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
      },
    });
    const finish = (ok: boolean, detail: string) => {
      req.destroy();
      resolve({ id: 'ws', title: 'WS 握手可达', ok, detail });
    };
    req.once('upgrade', (res) => finish(res.statusCode === 101, `HTTP ${res.statusCode ?? 0}`));
    req.once('response', (res) => {
      const code = res.statusCode ?? 0;
      finish(code === 401, `HTTP ${code}（未带 Cookie，401 表示鉴权生效且路由存在）`);
    });
    req.once('timeout', () => finish(false, '握手超时'));
    req.once('error', (err) => finish(false, err instanceof Error ? err.message : String(err)));
    req.setTimeout(timeoutMs);
    req.end();
  });
}

export async function probeLocal(baseUrl: string, staticFile = '/icon-192.png'): Promise<ProbeItem[]> {
  const items: ProbeItem[] = [];
  const health = await fetchText(`${baseUrl}/healthz`).catch((e) => ({ status: 0, body: '', error: e }));
  let healthOk = false;
  let healthDetail = `HTTP ${health.status}`;
  try {
    const data = JSON.parse(health.body) as { status?: string; db?: string; version?: string };
    healthOk = health.status === 200 && data.status === 'ok' && data.db === 'ok';
    healthDetail = `HTTP ${health.status}，status=${data.status}，db=${data.db}，version=${data.version}`;
  } catch {
    healthDetail += '，响应不是合法 JSON';
  }
  items.push({ id: 'healthz', title: '/healthz 含 DB 与版本', ok: healthOk, detail: healthDetail });

  for (const [id, title, file] of [
    ['home', '首页 200', '/'],
    ['manifest', 'manifest 200', '/manifest.json'],
    ['static', '静态资源 200', staticFile],
  ] as const) {
    const res = await fetchText(`${baseUrl}${file}`).catch(() => ({ status: 0, body: '' }));
    items.push({ id, title, ok: res.status === 200, detail: `HTTP ${res.status}` });
  }
  items.push(await wsHandshake(baseUrl));
  return items;
}

export async function probePublic(origin: string): Promise<ProbeItem[]> {
  const items: ProbeItem[] = [];
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return [{ id: 'public-origin', title: '公网地址', ok: false, detail: 'PUBLIC_ORIGIN 非法' }];
  }
  if (url.protocol !== 'https:') {
    return [{ id: 'public-origin', title: '公网地址', ok: false, detail: '公网探活必须使用 https' }];
  }
  const res = await fetchText(`${url.origin}/healthz`).catch((e: Error) => ({ status: 0, body: '', error: e.message, certValidTo: undefined }));
  let data: { status?: string; db?: string; version?: string } = {};
  try {
    data = JSON.parse(res.body) as typeof data;
  } catch {
    // 下面是明确的失败结果，不吞掉错误
  }
  const ok = res.status === 200 && data.status === 'ok' && data.db === 'ok';
  items.push({
    id: 'public-healthz',
    title: '公网 HTTPS 探活',
    ok,
    detail: `HTTP ${res.status}，status=${data.status}，db=${data.db}，version=${data.version}，证书有效期至 ${res.certValidTo ?? '未知'}`,
  });
  if (!ok && 'error' in res) items[0]!.detail += `；${String(res.error)}`;
  return items;
}

export async function runProbe(opts: { baseUrl?: string; origin?: string; skipPublic?: boolean } = {}): Promise<ProbeReport> {
  const baseUrl = opts.baseUrl ?? 'http://127.0.0.1:3000';
  const local = await probeLocal(baseUrl);
  const pub = opts.skipPublic || !opts.origin ? [] : await probePublic(opts.origin);
  const all = [...local, ...pub];
  return { local, public: pub, ok: all.length > 0 && all.every((i) => i.ok) };
}

/** 端口占用探测：部署前用，避免起服务时静默失败。 */
export function portInUse(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (used: boolean) => {
      socket.destroy();
      resolve(used);
    };
    socket.setTimeout(1500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}
