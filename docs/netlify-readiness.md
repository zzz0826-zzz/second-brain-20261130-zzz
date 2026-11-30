# Netlify 部署就绪报告（N1 预检）

> 生成时间：2026-11-30　｜　预检命令：`npm run doctor:netlify`　｜　代码版本：v0.1.0
> 本轮**只做只读预检**，未修改任何业务逻辑。本报告先交用户审阅，确认后才进入任务二（N2）。

---

## 0. 判定口径与真实输出

预检把每一项分成三类，且**环境不适用一律不标 PASS**：

- **PASS**：当前代码/配置确实满足，且有可检查的证据。
- **WARN**：平台限制、需要人工在平台确认、或当前单实例下可用但多实例会失效；**不算通过**。
- **FAIL**：不满足，部署前必须处理。

真实汇总：**通过 7，警告 6，失败 14**。门禁结论：**当前未达到 Netlify 部署条件**。

已通过 7 项：Postgres 四份等价迁移齐备、登录锁定已落库、密钥从环境变量读取、无外部 CDN/付费服务、SW 不缓存 API/WS、预检版本、自有服务器备选路径保留。

已警告 6 项：账号 EA 准入无法离线核验、WS 心跳随实例销毁（无数据后果）、WS 房间仅同实例有效、运维脚本本地落盘、自有域名与备案未配置、`*.netlify.app` 大陆不可靠。

失败 14 项见下一章。

---

## 1. 必须改（14 项 FAIL）

### 1.1 平台与工具链

| # | 检查项 | 现状与后果 | 处理方式 | 验收标准 |
|---|---|---|---|---|
| 1 | Netlify CLI | 本机**未安装** `netlify-cli`，无法 `netlify dev / deploy / link` | `npm i -D netlify-cli@^27.17.0` 后 `npx netlify login` | `npx netlify --version` ≥ 27.17.0 |
| 2 | Node 版本 | 本机 **22.22.2**；Netlify Server 要求 **Node 24+**，低版本无法在本地复现线上行为 | 安装 Node 24+（如 `nvm install 24`） | `node -v` 主版本 ≥ 24 |
| 3 | `netlify.toml` | **文件不存在**，构建命令、发布目录、Server 入口、路由转发无处定义 | 新增：build=`npm run build`、publish=`web/dist`、`[server]` 指向 `netlify/server/index.ts`；显式转发 `/api`、`/ws`，并把 `/manifest.webmanifest` 交给应用 | `doctor:netlify` 该项转 PASS |
| 4 | Server 入口 | 缺少 `netlify/server/index.ts`，没有 `onStart / onHealthCheck / onShutdown` | 复用现有 `buildApp`，不重写路由：onStart 建池并确认迁移；onHealthCheck 复用 `/healthz`；onShutdown 关 WS 与连接池 | 本地 `netlify dev` 可起服务并探活 |

> 说明：第 1、2 项是**本机环境**未就绪；第 3、4 项是**项目代码**未就绪。两者都不能标 PASS。

### 1.2 数据库（最大工作量）

| # | 检查项 | 现状与后果 | 处理方式 | 验收标准 |
|---|---|---|---|---|
| 5 | `DB_DRIVER` | 当前 `.env` 是 `sqlite`；Netlify 实例除 `/tmp` 外文件系统只读，缩容后文件不持久，SQLite 数据会丢 | 平台环境变量设 `DB_DRIVER=postgres`；本地开发继续用 sqlite | 线上 `/healthz` 显示 postgres 且迁移版本一致 |
| 6 | 连接串获取 | `config.ts` 只有 `PG_DATABASE_URL / DATABASE_URL`，没有 `NETLIFY_DB_URL` 或 `getConnectionString()` | 接入 `@netlify/database` 的平台注入；连接串不进仓库 | doctor 转 PASS；仓库全局检索无明文连接串 |
| 7 | 迁移执行器 | `migrate.ts` 只调用 `better-sqlite3` 的 `sqlite.exec / prepare`，PG 上跑不了 | 新增 Postgres 执行分支（`pg` 依赖已在 package.json），保留 SQLite 分支 | 两种驱动都能应用迁移，86/20 测试不退化 |
| 8 | 同步 API | 约 **60 处** `.get()/.run()` 同步调用，Drizzle 的 Postgres 构建器没有这两个方法 | 统一改成两套驱动都支持的**异步调用面**；不是"改个 driver 就完事" | 本地 86 单测 + 20 e2e 全绿；PG 驱动下同一套测试可跑 |
| 9 | 运行时文件写入 | `src/db/client.ts` 的 `mkdirSync` 创建 SQLite 目录；只读文件系统上直接失败 | 随 Postgres 改造移除运行时文件写入；**不要**把 SQLite 挪到 `/tmp` 假装持久 | 运行时代码中无 SQLite 文件读写 |

**已具备的好消息**：`migrations/postgres/0000_init.sql`、`0001_sync.sql`、`0002_s4.sql`、`0003_pair.sql` 四份等价 SQL 都已存在，不需要从零写迁移。

### 1.3 缩容到零的适配

| # | 检查项 | 现状与后果 | 处理方式 | 验收标准 |
|---|---|---|---|---|
| 10 | 限流计数 | `src/app.ts` 的 `@fastify/rate-limit` 用**进程内存**计数；缩容或重启后清零，等于防爆破失效 | 改为落库或平台缓存计数 | 新增测试证明重启后计数仍生效 |
| 11 | 前端冷启动 | `api.ts` 与 `sync-client.ts` 的 `fetch` **没有超时/中止**；冷启动首包慢时页面无反馈 | 加 `AbortController` + 超时，5xx/超时映射为顶栏状态并自动重试 | e2e 覆盖首次失败后恢复，不白屏 |
| 12 | 备份策略 | `scripts/backup.ts` 是同盘 `backups/` 文件轮转；线上不可用 | 改为平台快照/对象存储等**异址**方案 | 真实演练"备份→恢复新库→逐字段比对" |
| 13 | `.gitignore` | 未忽略 `.netlify/`，`netlify link` 后的本地状态可能被误提交 | 增加 `.netlify/`（`.env` 已忽略，保持不变） | doctor 转 PASS |
| 14 | `PUBLIC_ORIGIN` | 当前 `http://localhost:3123`；PWA 安装、SW 注册、Secure Cookie 都要求安全上下文 | 设 `https://你的域名` | doctor 转 PASS，probe 公网探活全绿 |

### 1.4 已经合规、不需要改的关键红线

- **登录失败锁定**：`login_attempts` 已落库，重启不失效（本次预检确认）。
- **密钥来源**：`SESSION_SECRET` 只从 `process.env` 读，无硬编码。
- **隔离与校验**：越权 404、zod `.strict()`、Secure/HttpOnly/SameSite 在 https 下无需放宽。
- **LAN 模式**：公网生产下必须显式禁用并加防护性校验（N3 处理），测试保留但断言生产配置不生效。
- **无外部依赖**：二维码、图标、语音均本地实现；SW 只缓存 index.html 与静态资源。

---

## 2. 建议改（不阻塞部署，但影响体验与可维护性）

| 项 | 说明 |
|---|---|
| 运维脚本落盘 | `scripts/backup.ts`、`scripts/lan.ts` 会在本地写备份/二维码 PNG；线上不执行这些脚本，但备份策略必须重写（见 1.3-12）。本地脚本保留，不要删。 |
| 自有域名与备案 | 当前仍指向 localhost。面向大陆用户，默认 `*.netlify.app` 不可靠，应绑自有已备案域名。 |
| WS 房间广播 | `rooms` 是进程内 Map；EA 单实例上限 1 时可工作，多实例会丢广播。建议以数据库变更 + 客户端增量拉取为真相源，文档写明单实例前提。 |
| WS 心跳定时器 | `src/plugins/ws.ts` 的 30 秒 `setInterval` 随实例销毁，只断连、不丢数据；无需改造，但要在文档里说明。 |
| 备选部署路线 | Docker/Caddy、pm2、LAN 模式文件都在，若不接受 EA 限制可回退，不要删除。 |

---

## 3. 无法在 Netlify 上做（诚实清单）

以下不是"还没做"，而是**平台约束下做不到或必须改变形态**，不会用"部署成功"掩盖。完整的九项清单、三项叠加评估与到期提醒降级的明确结论，已独立成文：[`docs/netlify-known-limitations.md`](netlify-known-limitations.md)。

摘要：①真离线 ②跨实例内存广播 ③无限常驻定时任务 ④SQLite 线上存储 ⑤同盘文件备份 ⑥默认域名大陆可靠访问 ⑦无冷启动延迟 ⑧命令行核验 EA 资格 ⑨Node 22 本地复现。其中第 1、6、7 项叠加对国内手机日常使用的影响已在独立文档中给出**明确结论**（默认域名下不可接受、绑自有备案域名后属降级可用），不留给使用者自行判断。

---

## 4. SQLite → Postgres 方案与风险（正式方案）

**方案：双 schema + 统一异步调用面，本地开发与 CI 完全不动。**

- 保留 `sqliteTable` 供 86 单测 / 20 e2e 使用；新增 `pgTable` 定义供生产。
- 把约 60 处 `.get()/.run()` 与 7 处同步 `db.transaction()` 改为两套驱动都支持的异步写法。
- 连接串走 `@netlify/database` 的 `getConnectionString()` / `NETLIFY_DB_URL`，不用 `DATABASE_URL` 文件路径。
- 迁移以平台应用为准，项目内保留 SQL 源与"代码期望版本 vs 线上已应用版本"一致性校验。

| 风险点 | 处理 |
|---|---|
| 排序/大小写 | 用 `lower(email)` 函数索引（PG 迁移已有）；复合游标 `(updated_at, id)` 两端同序 |
| 时间戳精度 | 统一 UTC ISO 字符串比较，避开 `TIMESTAMPTZ` 微秒与 SQLite 文本差异 |
| 布尔/自增 | 项目用 TEXT 存布尔、文本 UUID 作主键，天然规避 |
| 并发写 | `clientOpId` 唯一索引 + PG `READ COMMITTED`，保留 409 冲突语义 |
| JSON | `preferences.data` 保持 TEXT，不做 jsonb 转换 |

**数据迁移**：自动备份 → 行数统计 → 逐字段抽样比对 → 事务导入 → 失败回滚；任一项不一致即中止。

---

## 5. 缩容到零的具体影响与设计

| 能力 | 缩容后的真实后果 | 设计 |
|---|---|---|
| 会话 | `sessions` 表在 DB，不丢 | 保持 |
| 登录锁定 | `login_attempts` 表在 DB，不丢 | 保持 |
| 限流 | 内存计数清零，防爆破失效 | **改落库**，加重启后计数测试 |
| WS 广播 | 房间 Map 随实例消失 | 以 DB + pull 为真相源；焦点刷新/重连补齐 |
| 定时提醒 | 进程内定时器随实例销毁 | 用户打开时才计算，无常驻定时器 |
| 离线队列 | localStorage 持久，不丢 | 冷启动首次打开沿用 `pull → flush → connect` 顺序 |
| 未落盘写操作 | 缩容前可能丢失 | `onShutdown` 冲刷后再关闭 WS 与连接池 |

---

## 6. 需要你准备/操作的事项（按顺序）

1. Netlify 账号 + credit-based 计划（Free/Personal 可用但单实例上限 1），控制台确认 Server Early Access 可见。
2. 本地安装 **Node 24+**（当前 22.22.2）。
3. 安装并登录 Netlify CLI **≥ 27.17.0**（`netlify login`）。
4. 把项目推到 Git 仓库（当前**无远程**），Netlify 从 Git 部署。
5. 创建站点，安装 `@netlify/database` 触发建库，用平台注入的 `NETLIFY_DB_URL`。
6. 平台配置环境变量：`SESSION_SECRET`（≥32 随机）、`PUBLIC_ORIGIN=https://...`、`NODE_ENV=production`、`DB_DRIVER=postgres`、`LAN_MODE=false`、邀请码策略。**不要提交 `.env`**。
7. 自有域名 + DNS；面向大陆用户完成 ICP 备案。
8. 手机真机（Android Chrome + iOS Safari 各一台最理想）。
9. 决定备份存放位置（平台快照 / 对象存储）与密钥轮换窗口。
10. 若不接受 EA 与休眠限制，改走已有的自有服务器路径（Docker/Caddy/pm2 完整保留）。

---

## 7. 分期计划与当前位置

| 阶段 | 内容 | 可运行判据 | 状态 |
|---|---|---|---|
| N1 | `doctor:netlify` + 本报告 | 预检逐项 PASS/WARN/FAIL，先交你审 | ✅ 本轮完成 |
| N2 | 双 schema、异步调用面、PG 迁移执行器、SQLite→PG 迁移脚本 | 本地 86/86 + 20/20 不退化 | ⏸ 等你确认 |
| N3 | Server 入口与 hooks、`netlify.toml`、路由、LAN 硬禁用、限流落库、冷启动容错 | 本地 `netlify dev` 可跑通 | ⏸ |
| N4 | 配对落地安装引导、公网 https 二维码、改名后重装提示 | e2e 新增分支全绿 | ⏸ |
| N5 | 线上部署、probe 扩展、四场景同步验证、备份演练、文档回填 | 探活全绿 + 验收手册签署表回填三项 | ⏸ |

每阶段末尾都会贴 `typecheck / build / npm test(≥86) / test:e2e(≥20)` 真实输出，测试不删、不跳、不放宽断言。

---

## 请确认

1. 上述可行性裁决、14 项必须改、诚实清单是否认可。
2. SQLite→Postgres 采用"双 schema + 异步调用面"是否认可（本地测试保持 SQLite）。
3. 缩容到零的处理设计是否认可。
4. 分期计划 N2→N5 是否按此推进。

**确认后我才开始 N2；本轮没有改动业务代码。**
