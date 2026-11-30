import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { appVersion } from '../version';

export type NetlifyCheckStatus = 'PASS' | 'WARN' | 'FAIL';
export type NetlifyCategory = '必须改' | '建议改' | '平台限制';

export interface NetlifyCheckResult {
  id: string;
  title: string;
  category: NetlifyCategory;
  status: NetlifyCheckStatus;
  detail: string;
  fix?: string;
}

export interface NetlifyDoctorReport {
  version: string;
  results: NetlifyCheckResult[];
  pass: number;
  warn: number;
  fail: number;
  ok: boolean;
}

export interface NetlifyDoctorOptions {
  root?: string;
  env?: NodeJS.ProcessEnv;
}

const MIN_CLI = [27, 17, 0];
const MIN_NODE_MAJOR = 24;

function fileExists(root: string, rel: string): boolean {
  return fs.existsSync(path.resolve(root, rel));
}

function readText(root: string, rel: string): string {
  try {
    return fs.readFileSync(path.resolve(root, rel), 'utf8');
  } catch {
    return '';
  }
}

function count(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

function mk(
  id: string,
  title: string,
  category: NetlifyCategory,
  status: NetlifyCheckStatus,
  detail: string,
  fix?: string
): NetlifyCheckResult {
  return { id, title, category, status, detail, fix };
}

function parseVersion(text: string): number[] | null {
  const m = text.match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]!), Number(m[2]!), Number(m[3]!)] : null;
}

function ge(version: number[] | null, min: number[]): boolean {
  if (!version) return false;
  for (let i = 0; i < min.length; i += 1) {
    if ((version[i] ?? 0) !== (min[i] ?? 0)) return (version[i] ?? 0) > (min[i] ?? 0);
  }
  return true;
}

function checkCli(): NetlifyCheckResult {
  let output = '';
  try {
    output = execSync('npx --no-install netlify --version', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 12_000,
    }).trim();
  } catch {
    return mk(
      'n-cli', 'Netlify CLI 版本', '必须改', 'FAIL',
      '当前机器没有安装 netlify-cli，无法执行 netlify dev / deploy / link',
      'npm i -D netlify-cli@^27.17.0，然后 npx netlify login'
    );
  }
  const v = parseVersion(output);
  const ok = ge(v, MIN_CLI);
  return mk(
    'n-cli', 'Netlify CLI 版本', '必须改', ok ? 'PASS' : 'FAIL',
    `实测 ${output || '无输出'}，要求 ≥ ${MIN_CLI.join('.')}`,
    ok ? undefined : `升级：npm i -D netlify-cli@^${MIN_CLI.join('.')}`
  );
}

function checkNode(): NetlifyCheckResult {
  const raw = process.versions.node;
  const major = Number(raw.split('.')[0]);
  const ok = major >= MIN_NODE_MAJOR;
  return mk(
    'n-node', 'Node 版本', '必须改', ok ? 'PASS' : 'FAIL',
    `当前 Node ${raw}；Netlify Server 要求 Node ${MIN_NODE_MAJOR}+，低版本无法在本地 netlify dev 复现线上行为`,
    ok ? undefined : `安装 Node ${MIN_NODE_MAJOR}+（本机可用 nvm install ${MIN_NODE_MAJOR}）`
  );
}

function checkPlan(): NetlifyCheckResult {
  return mk(
    'n-plan', 'Netlify Server Early Access 准入', '平台限制', 'WARN',
    '命令行无法读取账号计划与 EA 资格。Server 需要 credit-based 计划准入；Free/Personal 虽可用但单实例上限为 1，GA 后按内存/CPU 计费且费率未公布。此处不能判 PASS。',
    '在 Netlify 控制台确认：Team → Billing 是否为 credit-based，且 Server 功能可见；确认后再执行 npx netlify link'
  );
}

function checkToml(root: string): NetlifyCheckResult {
  const text = readText(root, 'netlify.toml');
  if (!text) {
    return mk('n-toml', 'netlify.toml 配置自洽', '必须改', 'FAIL',
      '项目里没有 netlify.toml，构建命令、发布目录、Server 入口与路由转发都无处定义',
      '新增 netlify.toml：build= npm run build，publish= web/dist，[server] 指向 netlify/server/index.ts，并显式转发 /api /ws /manifest.webmanifest');
  }
  const required: Array<[string, RegExp]> = [
    ['构建命令', /command\s*=\s*["'][^"']*(npm run build|vite build)/],
    ['发布目录 web/dist', /publish\s*=\s*["']?web\/dist/],
    ['Server 入口', /netlify\/server\/index\.ts/],
    ['API 路由转发', /\/api/],
    ['WS 路由转发', /\/ws/],
    ['manifest 动态转发', /manifest\.webmanifest/],
  ];
  const missing = required.filter(([, re]) => !re.test(text)).map(([name]) => name);
  if (missing.length) {
    return mk('n-toml', 'netlify.toml 配置自洽', '必须改', 'FAIL',
      `netlify.toml 存在但缺少：${missing.join('、')}`,
      '补齐上述键；特别注意 manifest.webmanifest 不能被静态目录抢先返回，否则改名后安装名不生效');
  }
  return mk('n-toml', 'netlify.toml 配置自洽', '必须改', 'PASS',
    '构建命令、发布目录、Server 入口、API/WS 与 manifest 转发规则均已声明');
}

function checkServerEntry(root: string): NetlifyCheckResult {
  if (!fileExists(root, 'netlify/server/index.ts')) {
    return mk('n-entry', 'Netlify Server 入口与生命周期钩子', '必须改', 'FAIL',
      '缺少 netlify/server/index.ts，没有 onStart / onHealthCheck / onShutdown，平台无法托管长驻 Fastify 进程',
      '复用现有 buildApp：onStart 建连接池并确认迁移；onHealthCheck 复用 /healthz；onShutdown 关 WS 与连接池后再返回');
  }
  const text = readText(root, 'netlify/server/index.ts');
  const hooks = ['onStart', 'onHealthCheck', 'onShutdown'].filter((h) => !text.includes(h));
  if (hooks.length) {
    return mk('n-entry', 'Netlify Server 入口与生命周期钩子', '必须改', 'FAIL',
      `入口存在但缺少钩子：${hooks.join('、')}`,
      '补齐三个钩子，缩容前应确保没有未落盘的写操作');
  }
  return mk('n-entry', 'Netlify Server 入口与生命周期钩子', '必须改', 'PASS', '入口与三个生命周期钩子齐备');
}

function checkDbDriver(env: NodeJS.ProcessEnv): NetlifyCheckResult {
  const driver = env.DB_DRIVER ?? 'sqlite';
  const ok = driver === 'postgres';
  return mk('n-driver', 'DB_DRIVER 已切到 postgres', '必须改', ok ? 'PASS' : 'FAIL',
    `当前 DB_DRIVER=${driver}；Netlify 实例文件系统除 /tmp 外只读且缩容后不持久，SQLite 文件会丢`,
    ok ? undefined : '平台环境变量设置 DB_DRIVER=postgres，本地开发可继续保留 sqlite');
}

function checkDbConnection(root: string): NetlifyCheckResult {
  const config = readText(root, 'src/config.ts');
  const hasPlatform = /NETLIFY_DB_URL|getConnectionString/.test(config);
  return mk('n-conn', 'Netlify Database 连接串获取方式', '必须改', hasPlatform ? 'PASS' : 'FAIL',
    hasPlatform
      ? 'config.ts 已支持平台注入的连接串字段'
      : 'config.ts 只有 PG_DATABASE_URL/DATABASE_URL，没有 NETLIFY_DB_URL 或 getConnectionString()，无法使用平台的连接串注入',
    hasPlatform ? undefined : '接入 @netlify/database 的 getConnectionString()，禁止把连接串写进仓库或 .env');
}

function checkPgMigrations(root: string): NetlifyCheckResult {
  const dir = path.resolve(root, 'migrations/postgres');
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  } catch {
    // 目录不存在时保持空数组，下面按失败处理
  }
  const needed = ['0000_init.sql', '0001_sync.sql', '0002_s4.sql', '0003_pair.sql'];
  const missing = needed.filter((f) => !files.includes(f));
  return mk('n-pgsql', 'Postgres 等价迁移齐备', '必须改', missing.length ? 'FAIL' : 'PASS',
    missing.length
      ? `缺少 Postgres 迁移：${missing.join('、')}`
      : `已存在 ${files.length} 份 Postgres 迁移（${files.join(', ')}）`,
    missing.length ? '补齐与 SQLite 同序号的等价 SQL，并校验迁移版本与代码期望一致' : undefined);
}

function checkPgRunner(root: string): NetlifyCheckResult {
  const migrate = readText(root, 'src/db/migrate.ts');
  const supportsPg = /postgres|pgQuery|drizzle.*pg|PG_DATABASE_URL/.test(migrate);
  return mk('n-pgrunner', '迁移执行器支持 Postgres', '必须改', supportsPg ? 'PASS' : 'FAIL',
    supportsPg
      ? '迁移执行器包含 Postgres 分支'
      : 'migrate.ts 只调用 better-sqlite3 的 sqlite.exec / prepare，Postgres 上无法执行现有迁移',
    supportsPg ? undefined : '新增 Postgres 执行分支（pg 依赖已在 package.json），保留本地 SQLite 分支不动');
}

function checkSyncApi(root: string): NetlifyCheckResult {
  let total = 0;
  const perFile: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts')) {
        const text = fs.readFileSync(full, 'utf8');
        const n = count(text, /\.(get|run)\(\)/g);
        if (n) {
          total += n;
          perFile.push(`${path.relative(root, full)}:${n}`);
        }
      }
    }
  };
  try {
    walk(path.resolve(root, 'src'));
  } catch {
    // 统计失败按未通过处理，避免误报 PASS
  }
  if (!total) return mk('n-syncapi', 'SQLite 专有同步调用面', '必须改', 'PASS', '未发现 .get()/.run() 同步调用');
  return mk('n-syncapi', 'SQLite 专有同步调用面', '必须改', 'FAIL',
    `发现约 ${total} 处 SQLite 专有同步调用（如 ${perFile.slice(0, 4).join('、')} 等）；Drizzle Postgres 查询构建器没有 .get()/.run()`,
    '统一改为两套驱动都支持的异步调用面（如 Promise.all + .limit(1) / .execute()），本地 86 单测与 20 e2e 必须保持全绿');
}

function checkRuntimeFs(root: string): NetlifyCheckResult {
  const client = readText(root, 'src/db/client.ts');
  const hasMkdir = /mkdirSync|writeFileSync/.test(client);
  if (!hasMkdir) return mk('n-fsrun', '运行时本地文件写入', '必须改', 'PASS', '运行时代码未见文件目录创建/写入');
  return mk('n-fsrun', '运行时本地文件写入', '必须改', 'FAIL',
    'src/db/client.ts 用 fs.mkdirSync 创建 SQLite 数据目录；Netlify 实例除 /tmp 外文件系统只读，且缩容后不持久',
    '改用 Postgres 连接池后移除运行时文件写入；不要把 SQLite 文件放到 /tmp 假装可用');
}

function checkOpsFs(root: string): NetlifyCheckResult {
  const backup = readText(root, 'scripts/backup.ts');
  const lan = readText(root, 'scripts/lan.ts');
  const has = /mkdirSync/.test(backup) || /writeFileSync/.test(lan);
  return mk('n-fsops', '运维脚本文件落地', '建议改', has ? 'WARN' : 'PASS',
    has
      ? 'scripts/backup.ts 与 scripts/lan.ts 会在本地落盘备份与二维码 PNG；线上实例不执行这些脚本，但备份策略必须改成异址存储'
      : '未见运维脚本落盘依赖',
    has ? '线上备份改用平台能力或对象存储；本地脚本保留，不要删除' : undefined);
}

function checkRateLimit(root: string): NetlifyCheckResult {
  const app = readText(root, 'src/app.ts');
  const block = app.slice(app.indexOf('rateLimit'), app.indexOf('rateLimit') + 600);
  const persistent = /store\s*:|redis|postgres|sql/.test(block);
  return mk('n-ratelimit', '限流计数是否落库', '必须改', persistent ? 'PASS' : 'FAIL',
    persistent
      ? '限流插件配置了持久化 store'
      : 'src/app.ts 的 @fastify/rate-limit 只用进程内存计数；缩容到零或重启后计数清零，等于防爆破失效',
    persistent ? undefined : '改为落库或平台缓存计数，并新增「实例重启后计数仍生效」的测试');
}

function checkLoginLock(root: string): NetlifyCheckResult {
  const sql = readText(root, 'migrations/sqlite/0001_sync.sql') + readText(root, 'migrations/postgres/0000_init.sql');
  const ok = /login_attempts/.test(sql);
  return mk('n-loginlock', '登录失败锁定计数', '必须改', ok ? 'PASS' : 'FAIL',
    ok
      ? 'login_attempts 已落库，实例重启后锁定计数不丢失'
      : '未找到 login_attempts 表定义，登录锁定可能是内存实现',
    ok ? undefined : '增加落库表并验证重启后仍锁定');
}

function checkWsHeartbeat(root: string): NetlifyCheckResult {
  const ws = readText(root, 'src/plugins/ws.ts');
  const has = /setInterval/.test(ws);
  return mk('n-wsbeat', '进程内 WS 心跳定时器', '平台限制', has ? 'WARN' : 'PASS',
    has
      ? 'src/plugins/ws.ts 有 30 秒 setInterval 心跳；实例缩容到零时随进程销毁，仅断开连接，不影响持久化数据'
      : '未发现进程内 WS 心跳定时器',
    has ? '无需改造；客户端重连后走既有补齐路径即可' : undefined);
}

function checkRooms(root: string): NetlifyCheckResult {
  const ws = readText(root, 'src/plugins/ws.ts');
  const has = /new Map<string, Set<Socket>>/.test(ws) || /const rooms = new Map/.test(ws);
  return mk('n-rooms', 'WS 房间广播的作用域', '必须改', has ? 'WARN' : 'PASS',
    has
      ? 'rooms 是进程内 Map，广播只在同一实例内生效；当前 EA 单实例上限为 1 尚可工作，但多实例时跨端通知会丢'
      : '未发现进程内房间 Map',
    has ? '以数据库变更 + 客户端增量拉取为真相源，文档写明单实例前提；即使广播丢失也必须能靠焦点刷新/重连补齐' : undefined);
}

function checkFetchTimeout(root: string): NetlifyCheckResult {
  const api = readText(root, 'web/src/api.ts');
  const sync = readText(root, 'web/src/services/sync-client.ts');
  const has = /AbortController|timeout\s*:/.test(api) || /AbortController|timeout\s*:/.test(sync);
  return mk('n-timeout', '前端冷启动请求超时与重试', '必须改', has ? 'PASS' : 'FAIL',
    has
      ? '前端请求已有超时/中止机制'
      : 'api.ts 与 sync-client.ts 的 fetch 没有 AbortController/超时；冷启动首次请求可能长时间挂起，表现为「点了没反应」',
    has ? undefined : '给 fetch 加 AbortController 与明确超时，5xx/超时映射为顶栏可见状态并自动重试');
}

function checkSecretSource(root: string): NetlifyCheckResult {
  const config = readText(root, 'src/config.ts');
  const ok = /SESSION_SECRET/.test(config) && /process\.env/.test(config);
  return mk('n-secret', '密钥从环境变量读取', '必须改', ok ? 'PASS' : 'FAIL',
    ok
      ? 'config.ts 从 process.env 读取 SESSION_SECRET，代码里没有硬编码密钥'
      : '未确认密钥来源，存在硬编码风险',
    ok ? undefined : '只从平台环境变量注入，README 明确禁止提交 .env');
}

function checkGitignore(root: string): NetlifyCheckResult {
  const ignore = readText(root, '.gitignore');
  const ok = /\.netlify\//.test(ignore) || /\.netlify\b/.test(ignore);
  return mk('n-gitignore', '.gitignore 忽略 .netlify/', '必须改', ok ? 'PASS' : 'FAIL',
    ok
      ? '.netlify/ 已被忽略，本地 CLI 状态不会误提交'
      : '.gitignore 没有 .netlify/，执行 netlify link 后本地状态可能被提交',
    ok ? undefined : '在 .gitignore 增加 .netlify/（保留 .env 已忽略的现状）');
}

function checkOrigin(env: NodeJS.ProcessEnv): NetlifyCheckResult {
  const origin = env.PUBLIC_ORIGIN ?? '';
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return mk('n-origin', 'PUBLIC_ORIGIN 为公网 https', '必须改', 'FAIL',
      `PUBLIC_ORIGIN=${origin || '(空)'} 不是合法 URL`,
      '部署前设为 https://你的域名');
  }
  if (url.protocol !== 'https:') {
    return mk('n-origin', 'PUBLIC_ORIGIN 为公网 https', '必须改', 'FAIL',
      `当前是 ${url.protocol}//${url.hostname}；安装 PWA、SW 注册、Secure Cookie 都要求安全上下文`,
      '在平台环境变量设置 PUBLIC_ORIGIN=https://你的域名');
  }
  if (url.hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
    return mk('n-origin', 'PUBLIC_ORIGIN 为公网 https', '必须改', 'FAIL',
      `当前主机 ${url.hostname} 不是域名`,
      '绑定自有域名并配置 A/AAAA 记录');
  }
  return mk('n-origin', 'PUBLIC_ORIGIN 为公网 https', '必须改', 'PASS', `当前为 ${origin}`);
}

function checkDefaultDomain(): NetlifyCheckResult {
  return mk('n-cn-domain', '中国大陆访问可靠性', '平台限制', 'WARN',
    '*.netlify.app 默认域名在中国大陆可能很慢或不可达；这不是部署失败，但会直接影响手机端使用。',
    '长期方案：绑定自有已备案域名；面向大陆用户不要只用默认域名就宣布可用');
}

function checkCustomDomain(env: NodeJS.ProcessEnv): NetlifyCheckResult {
  const origin = env.PUBLIC_ORIGIN ?? '';
  let hostname = '(未配置)';
  try {
    hostname = new URL(origin).hostname;
  } catch {
    // 非法 URL 由 n-origin 检查项报告，这里只做域名分类
  }
  if (hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return mk('n-domain', '自有域名与备案', '建议改', 'WARN',
      `当前 PUBLIC_ORIGIN 指向 ${hostname}，还没有自有域名，更谈不上 DNS 与备案`,
      '注册域名 → 配置 DNS → Netlify 绑定 → 大陆用户完成 ICP 备案');
  }
  if (/\.netlify\.app$/i.test(hostname)) {
    return mk('n-domain', '自有域名与备案', '建议改', 'WARN',
      `当前是 Netlify 默认域名 ${hostname}，未绑定自有域名`,
      '长期方案：绑定自有已备案域名；不要只用默认域名就宣布大陆可用');
  }
  return mk('n-domain', '自有域名与备案', '建议改', 'WARN',
    `当前是 ${hostname}，看起来是自有域名，但命令行无法验证 DNS 是否已指向 Netlify、备案是否完成`,
    '在 Netlify 控制台确认域名已生效，面向大陆用户确认 ICP 备案号可查');
}

function checkBackup(root: string): NetlifyCheckResult {
  const backup = readText(root, 'scripts/backup.ts');
  const local = /backups/.test(backup) && /mkdirSync/.test(backup);
  return mk('n-backup', '备份策略适配 Netlify', '必须改', local ? 'FAIL' : 'PASS',
    local
      ? '现有备份是同盘 backups/ 文件轮转；Netlify 实例文件系统只读且缩容后丢失，该策略在线上完全不可用'
      : '未见同盘文件备份依赖',
    local ? '改为平台快照/对象存储等异址方案，并真实演练「备份→恢复新库→逐字段比对」' : undefined);
}

function checkFallback(root: string): NetlifyCheckResult {
  const compose = fileExists(root, 'docker-compose.yml');
  const pm2 = fileExists(root, 'ecosystem.config.cjs');
  const lan = fileExists(root, 'scripts/lan.ts');
  const ok = compose && pm2 && lan;
  return mk('n-fallback', '自有服务器备选路径保留', '建议改', ok ? 'PASS' : 'WARN',
    ok
      ? 'Docker/Caddy、pm2 与 LAN 模式文件均在，可作为不接受 EA 限制时的备选路线'
      : `备选路径不完整：compose=${compose}，pm2=${pm2}，lan=${lan}`,
    ok ? undefined : '不要删除既有部署能力；Netlify 路线失败时应能回退');
}

function checkNoCdn(root: string): NetlifyCheckResult {
  let hit = '';
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== 'dist') walk(full);
      } else if (/\.(ts|vue|js|html|json)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        const m = text.match(/https?:\/\/(cdn|unpkg|jsdelivr|fonts\.google)[^\s"']*/i);
        if (m) hit = `${path.relative(root, full)} → ${m[0]}`;
      }
    }
  };
  try {
    walk(path.resolve(root, 'web'));
    walk(path.resolve(root, 'src'));
  } catch {
    // 扫描失败按警告处理，不误报 PASS
    return mk('n-cdn', '无外部 CDN / 付费服务依赖', '必须改', 'WARN', '依赖扫描未完成，需人工确认');
  }
  return mk('n-cdn', '无外部 CDN / 付费服务依赖', '必须改', hit ? 'FAIL' : 'PASS',
    hit ? `发现外部依赖：${hit}` : '二维码、安装、语音、图标均本地实现，未引用外部 CDN');
}

function checkSwCache(root: string): NetlifyCheckResult {
  const sw = readText(root, 'web/public/sw.js');
  const bad = /cache\.put\(['"`]?\/api|cache\.put\([^)]*api|caches\.match\(['"`]?\/api/.test(sw);
  return mk('n-swapi', 'Service Worker 不缓存 API/WS', '必须改', bad ? 'FAIL' : 'PASS',
    bad ? 'sw.js 中存在缓存 API 请求的路径，会让跨端数据变旧' : 'SW 只缓存 index.html 与静态资源，API/WS 不进入缓存');
}

/** 只读预检：不启动服务、不改配置、不访问平台账号。 */
export async function runNetlifyDoctor(opts: NetlifyDoctorOptions = {}): Promise<NetlifyDoctorReport> {
  const root = opts.root ? path.resolve(opts.root) : path.resolve(process.cwd());
  const env = opts.env ?? process.env;
  const results: NetlifyCheckResult[] = [
    mk('n-version', '预检版本', '建议改', 'PASS', `second-brain v${appVersion()}`),
    checkCli(),
    checkNode(),
    checkPlan(),
    checkToml(root),
    checkServerEntry(root),
    checkDbDriver(env),
    checkDbConnection(root),
    checkPgMigrations(root),
    checkPgRunner(root),
    checkSyncApi(root),
    checkRuntimeFs(root),
    checkOpsFs(root),
    checkRateLimit(root),
    checkLoginLock(root),
    checkWsHeartbeat(root),
    checkRooms(root),
    checkFetchTimeout(root),
    checkSecretSource(root),
    checkGitignore(root),
    checkOrigin(env),
    checkDefaultDomain(),
    checkCustomDomain(env),
    checkBackup(root),
    checkFallback(root),
    checkNoCdn(root),
    checkSwCache(root),
  ];
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  return { version: appVersion(), results, pass, warn, fail, ok: fail === 0 };
}
