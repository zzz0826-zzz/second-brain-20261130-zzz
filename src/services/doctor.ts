import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import dns from 'node:dns/promises';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { isPrivateAddress } from './network';
import { appVersion } from '../version';

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL';

export interface CheckResult {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  deploy: boolean;
  version: string;
  results: CheckResult[];
  pass: number;
  warn: number;
  fail: number;
  ok: boolean;
}

export interface DoctorOptions {
  root?: string;
  env?: NodeJS.ProcessEnv;
  deploy?: boolean;
}

const num = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

function result(id: string, title: string, status: CheckStatus, detail: string, fix?: string): CheckResult {
  return { id, title, status, detail, fix };
}

function tcpOpen(host: string, port: number, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function httpsProbe(origin: string, timeoutMs = 4000): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      resolve({ ok: false, detail: 'PUBLIC_ORIGIN 不是合法 URL' });
      return;
    }
    const req = https.get(
      { host: url.hostname, port: url.port || 443, path: '/healthz', rejectUnauthorized: true, timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode && res.statusCode < 500
          ? { ok: true, detail: `HTTPS ${res.statusCode}，证书校验通过` }
          : { ok: false, detail: `HTTPS ${res.statusCode}` });
      }
    );
    req.once('timeout', () => req.destroy(new Error('连接超时')));
    req.once('error', (err) => resolve({ ok: false, detail: err instanceof Error ? err.message : String(err) }));
  });
}

function commandAvailable(bin: string, args: string[]): boolean {
  try {
    execFileSync(bin, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function checkSessionSecret(env: NodeJS.ProcessEnv): CheckResult {
  const secret = env.SESSION_SECRET ?? '';
  if (!secret) return result('secret', 'SESSION_SECRET 已设置', 'FAIL', '未设置', '在 .env 中生成 32 位以上随机字符串');
  if (secret.includes('replace-me') || /^(?:test|dev|demo|changeme)/i.test(secret)) {
    return result('secret', 'SESSION_SECRET 已设置', 'FAIL', '仍是占位值', '用 openssl rand -hex 32 生成并替换');
  }
  if (secret.length < 32) {
    return result('secret', 'SESSION_SECRET 已设置', 'FAIL', `长度 ${secret.length} < 32`, '至少 32 个字符');
  }
  return result('secret', 'SESSION_SECRET 已设置', 'PASS', `长度 ${secret.length}，非占位值`);
}

function checkOrigin(env: NodeJS.ProcessEnv, deploy: boolean): CheckResult {
  const origin = env.PUBLIC_ORIGIN ?? '';
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return result('origin', 'PUBLIC_ORIGIN 配置', 'FAIL', '不是合法 URL', '例如 https://work.example.com');
  }
  if (env.NODE_ENV === 'production' || deploy) {
    if (url.protocol !== 'https:') {
      return result('origin', 'PUBLIC_ORIGIN 配置', 'FAIL', `生产环境使用 ${url.protocol}`, '改为 https:// 正式域名');
    }
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || isPrivateAddress(url.hostname)) {
      return result('origin', 'PUBLIC_ORIGIN 配置', 'FAIL', `域名是 ${url.hostname}`, '使用已解析到公网 IP 的正式域名');
    }
    return result('origin', 'PUBLIC_ORIGIN 配置', 'PASS', `${origin}`);
  }
  if (url.protocol === 'http:') {
    return result('origin', 'PUBLIC_ORIGIN 配置', 'WARN', `本地/试用环境使用 http（${origin}）`, '正式上线前必须改为 https 域名');
  }
  return result('origin', 'PUBLIC_ORIGIN 配置', 'PASS', origin);
}

function checkProxy(env: NodeJS.ProcessEnv, deploy: boolean, compose: boolean, composeText?: string): CheckResult {
  // Docker 路径下 compose 会覆盖 .env 的默认代理值，部署模式按实际生效值判断。
  const readCompose = (key: string): boolean | undefined => {
    const m = composeText?.match(new RegExp(`${key}:\\s*["']?(true|false)["']?`));
    return m?.[1] ? m[1] === 'true' : undefined;
  };
  const force = deploy && compose ? readCompose('FORCE_HTTPS') ?? String(env.FORCE_HTTPS ?? 'false') === 'true'
    : String(env.FORCE_HTTPS ?? 'false') === 'true';
  const trust = deploy && compose ? readCompose('TRUST_PROXY') ?? String(env.TRUST_PROXY ?? 'false') === 'true'
    : String(env.TRUST_PROXY ?? 'false') === 'true';
  const caddy = compose && !force && trust;
  const direct = force && !trust;
  if (caddy) return result('proxy', 'FORCE_HTTPS / TRUST_PROXY 组合', 'PASS', 'Caddy 终止 TLS：FORCE_HTTPS=false，TRUST_PROXY=true');
  if (direct) return result('proxy', 'FORCE_HTTPS / TRUST_PROXY 组合', 'PASS', '应用直接终止 TLS：FORCE_HTTPS=true，TRUST_PROXY=false');
  if (!deploy && !force && !trust) {
    return result('proxy', 'FORCE_HTTPS / TRUST_PROXY 组合', 'WARN', '本地 http 开发组合', '部署前按形态设置：Caddy=false/true，直出=true/false');
  }
  return result(
    'proxy', 'FORCE_HTTPS / TRUST_PROXY 组合',
    'FAIL', `FORCE_HTTPS=${force}，TRUST_PROXY=${trust}`,
    'Caddy 终止 TLS 应为 false/true；应用直出应为 true/false'
  );
}

function checkDatabase(root: string, env: NodeJS.ProcessEnv, deploy: boolean): CheckResult {
  if (env.DB_DRIVER === 'postgres') {
    const hasUrl = Boolean(env.PG_DATABASE_URL);
    const ready = commandAvailable('pg_isready', ['-q']);
    const status: CheckStatus = hasUrl && ready ? 'PASS' : deploy ? 'FAIL' : 'WARN';
    return result('db', '数据库与迁移', status,
      hasUrl ? `PostgreSQL 配置存在，pg_isready ${ready ? '可用' : '不可用'}` : '缺少 PG_DATABASE_URL',
      status === 'PASS' ? undefined : '配置 PG_DATABASE_URL 并安装 pg_isready');
  }
  const url = env.DATABASE_URL ?? './data/app.db';
  if (url === ':memory:') {
    return result('db', '数据库与迁移', 'WARN', '内存库不适用文件检查', '生产必须使用持久化数据库文件');
  }
  const file = path.resolve(root, url);
  if (!fs.existsSync(file)) {
    return result('db', '数据库与迁移', 'FAIL', `数据库文件不存在：${file}`, '先执行 npm run migrate 创建数据库');
  }
  try {
    fs.accessSync(file, fs.constants.R_OK | fs.constants.W_OK);
  } catch {
    return result('db', '数据库与迁移', 'FAIL', `进程无权读写：${file}`, '修正属主/权限（chmod 600 属主可读写）');
  }
  let sqlite: Database.Database | null = null;
  try {
    sqlite = new Database(file, { readonly: true, fileMustExist: true });
    const hasTable = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    if (!hasTable) {
      return result('db', '数据库与迁移', 'FAIL', '缺少 schema_migrations 表，迁移未应用', '执行 npm run migrate');
    }
    const applied = new Set(
      (sqlite.prepare('SELECT name FROM schema_migrations').all() as { name: string }[]).map((r) => r.name)
    );
    const dir = path.resolve(root, 'migrations/sqlite');
    const expected = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const missing = expected.filter((f) => !applied.has(f));
    if (missing.length) {
      return result('db', '数据库与迁移', 'FAIL', `未应用迁移：${missing.join(', ')}`, '执行 npm run migrate');
    }
    return result('db', '数据库与迁移', 'PASS', `可读写，${expected.length} 个迁移全部应用`);
  } catch (err) {
    return result('db', '数据库与迁移', 'FAIL', err instanceof Error ? err.message : String(err), '检查数据库文件完整性');
  } finally {
    sqlite?.close();
  }
}

function checkDist(root: string): CheckResult {
  const index = path.resolve(root, 'web/dist/index.html');
  const sw = path.resolve(root, 'web/dist/sw.js');
  if (!fs.existsSync(index)) {
    return result('dist', '前端构建产物', 'FAIL', '缺少 web/dist/index.html', '执行 npm run build:web');
  }
  if (!fs.existsSync(sw)) {
    return result('dist', '前端构建产物', 'FAIL', '缺少 web/dist/sw.js', '执行 npm run build:web');
  }
  let swText = '';
  try {
    swText = fs.readFileSync(sw, 'utf8');
  } catch (err) {
    return result('dist', '前端构建产物', 'FAIL', '无法读取 sw.js', err instanceof Error ? err.message : String(err));
  }
  if (swText.includes('__BUILD_ID__')) {
    return result('dist', '前端构建产物', 'FAIL', 'SW 的 BUILD_ID 未注入', '执行 npm run build:web（含 stamp-sw 脚本）');
  }
  return result('dist', '前端构建产物', 'PASS', 'index.html 与带 BUILD_ID 的 sw.js 均存在');
}

function checkManifest(root: string, env: NodeJS.ProcessEnv, deploy: boolean): CheckResult {
  const file = path.resolve(root, 'web/public/manifest.json');
  if (!fs.existsSync(file)) {
    return result('manifest', 'manifest 与 PUBLIC_ORIGIN 同域', 'FAIL', '缺少 manifest', '补齐 web/public/manifest.json');
  }
  let manifest: { start_url?: string; scope?: string; name?: string };
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof manifest;
  } catch {
    return result('manifest', 'manifest 与 PUBLIC_ORIGIN 同域', 'FAIL', 'manifest JSON 解析失败', '修正 manifest.json');
  }
  if (manifest.start_url !== '/' || manifest.scope !== '/' || !manifest.name) {
    return result('manifest', 'manifest 与 PUBLIC_ORIGIN 同域', 'FAIL',
      `start_url=${manifest.start_url}，scope=${manifest.scope}`, 'start_url 与 scope 都设为 /，并保留 name');
  }
  let origin: URL;
  try {
    origin = new URL(env.PUBLIC_ORIGIN ?? '');
  } catch {
    return result('manifest', 'manifest 与 PUBLIC_ORIGIN 同域', 'WARN', 'PUBLIC_ORIGIN 非法，无法核对同域', '先修正 PUBLIC_ORIGIN');
  }
  return result('manifest', 'manifest 与 PUBLIC_ORIGIN 同域', 'WARN',
    `配置同域（${origin.origin}）；部署前无法实测可达性`, 'npm run deploy 部署后会用 probe 实测 manifest 200');
}

async function checkPorts(root: string, env: NodeJS.ProcessEnv, deploy: boolean): Promise<CheckResult[]> {
  const port = num(env.PORT, 3000);
  const out: CheckResult[] = [];
  const occupied = await tcpOpen('127.0.0.1', port);
  out.push(occupied
    ? result('port-app', `应用端口 ${port} 未被占用`, deploy ? 'FAIL' : 'WARN',
      '端口已有进程监听，部署启动会失败', '停止占用进程或改 PORT 后重试')
    : result('port-app', `应用端口 ${port} 未被占用`, 'PASS', '127.0.0.1 探测为空闲'));
  if (!deploy) {
    out.push(result('port-acme', '80/443 可达', 'WARN', '本地模式无法判定公网入站', '在服务器上执行 doctor --deploy'));
    return out;
  }
  const domain = env.DOMAIN ?? '';
  if (!domain) {
    out.push(result('port-acme', '80/443 可达', 'FAIL', '未设置 DOMAIN', '在 .env 中设置正式域名'));
    return out;
  }
  let ip = '';
  try {
    const lookup = await dns.lookup(domain);
    ip = lookup.address;
  } catch {
    out.push(result('port-acme', '80/443 可达', 'FAIL', `${domain} 无法解析`, '设置 A/AAAA 记录并等待 DNS 生效'));
    return out;
  }
  if (isPrivateAddress(ip)) {
    out.push(result('port-acme', '80/443 可达', 'FAIL', `${domain} 解析到私网 ${ip}`, '公网证书签发需要公网 IP'));
    return out;
  }
  const p80 = await tcpOpen(ip, 80);
  const p443 = await tcpOpen(ip, 443);
  const status: CheckStatus = p80 && p443 ? 'PASS' : 'FAIL';
  out.push(result('port-acme', '80/443 可达', status,
    `${domain} -> ${ip}，80 ${p80 ? '通' : '不通'}，443 ${p443 ? '通' : '不通'}`,
    p80 ? undefined : 'ACME HTTP-01 必须能入站 80，放行安全组/防火墙'));
  return out;
}

function checkDisk(root: string): CheckResult {
  try {
    const st = fs.statfsSync(root);
    const freeGb = (st.bavail * st.bsize) / 1024 ** 3;
    if (freeGb < 1) {
      return result('disk', '磁盘剩余空间', 'FAIL', `仅剩 ${freeGb.toFixed(2)} GB`, '清理磁盘或扩容后再部署');
    }
    return result('disk', '磁盘剩余空间', 'PASS', `剩余 ${freeGb.toFixed(1)} GB`);
  } catch {
    return result('disk', '磁盘剩余空间', 'WARN', '当前平台不支持 statfs', '在服务器上人工检查 df -h');
  }
}

function checkDocker(root: string, deploy: boolean, compose: boolean): CheckResult {
  if (!compose) {
    return result('docker', 'Docker / Compose 可用', 'FAIL', '缺少 docker-compose.yml', '补齐编排文件');
  }
  const docker = commandAvailable('docker', ['--version']);
  const composeOk = docker && commandAvailable('docker', ['compose', 'version']);
  if (composeOk) return result('docker', 'Docker / Compose 可用', 'PASS', 'docker 与 docker compose 均可用');
  return result('docker', 'Docker / Compose 可用', deploy ? 'FAIL' : 'WARN',
    `docker=${docker}, compose=${composeOk}`, '安装 Docker 与 Compose 插件，或改用 pm2 路径');
}

function checkQuotas(env: NodeJS.ProcessEnv, deploy: boolean): CheckResult {
  const global = num(env.GLOBAL_PER_MIN, 100);
  const register = num(env.REGISTER_PER_MIN, 3);
  const maxRecords = num(env.MAX_RECORDS, 5000);
  const bad = global <= 0 || register <= 0 || maxRecords <= 0 || global > 1_000_000 || register > 1000 || maxRecords > 100_000_000;
  if (bad) {
    return result('quota', '配额与限流参数', 'FAIL', `GLOBAL_PER_MIN=${global}, REGISTER_PER_MIN=${register}, MAX_RECORDS=${maxRecords}`,
      '使用生产合理值：100 / 3 / 5000 起');
  }
  const loose = global > 1000 || register > 10 || maxRecords > 100_000;
  if (loose && deploy) {
    return result('quota', '配额与限流参数', 'WARN', `参数偏宽松：${global}/${register}/${maxRecords}`, '按实际容量收紧限流与配额');
  }
  return result('quota', '配额与限流参数', 'PASS', `${global}/${register}/${maxRecords}`);
}

function checkInvite(env: NodeJS.ProcessEnv): CheckResult {
  const inviteOnly = String(env.INVITE_ONLY ?? 'false') === 'true';
  if (inviteOnly) return result('invite', '邀请码策略', 'PASS', 'INVITE_ONLY=true，灰度期仅邀请注册');
  return result('invite', '邀请码策略', 'WARN', 'INVITE_ONLY=false，任何人可注册', '灰度期建议设 true 并准备 INVITE_CODES');
}

function checkVersion(): CheckResult {
  return result('version', '版本信息', 'PASS', appVersion());
}

/** 全量体检；不产生任何写操作，也不会启动服务。 */
export async function runDoctor(opts: DoctorOptions = {}): Promise<DoctorReport> {
  const root = opts.root ? path.resolve(opts.root) : path.resolve(process.cwd());
  const env = opts.env ?? process.env;
  const deploy = Boolean(opts.deploy);
  const composeFile = path.resolve(root, 'docker-compose.yml');
  const compose = fs.existsSync(composeFile);
  const composeText = compose ? fs.readFileSync(composeFile, 'utf8') : undefined;
  const results: CheckResult[] = [
    checkVersion(),
    checkSessionSecret(env),
    checkOrigin(env, deploy),
    checkProxy(env, deploy, compose, composeText),
    checkDatabase(root, env, deploy),
    checkDist(root),
    checkManifest(root, env, deploy),
    ...await checkPorts(root, env, deploy),
    checkDisk(root),
    checkDocker(root, deploy, compose),
    checkQuotas(env, deploy),
    checkInvite(env),
  ];
  if (deploy) {
    const probe = await httpsProbe(env.PUBLIC_ORIGIN ?? '');
    results.push(result('public', '公网 HTTPS 与证书', probe.ok ? 'PASS' : 'FAIL', probe.detail,
      probe.ok ? undefined : '确认 DNS、80/443、证书签发；Caddy 日志 docker compose logs caddy'));
  } else {
    results.push(result('public', '公网 HTTPS 与证书', 'WARN', '本地模式未实测公网证书', '在服务器上执行 doctor --deploy'));
  }
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  return { deploy, version: appVersion(), results, pass, warn, fail, ok: fail === 0 };
}
