# N1.5 平台前提验证报告（Netlify 路线的一票否决关卡）

> 生成时间：2026-11-30　｜　阶段定位：**N1.5，先于 N2**　｜　约束：不动数据库、不动那 60 处同步调用、不删不跳不放宽测试。
> 本阶段目的：在投入最重的 N2（60 处同步改异步 + 双 schema）之前，先用最小成本验证两个可能一票否决 Netlify 路线的前提——
> **① 账号是否有 Server Early Access 资格　② `*.netlify.app` 在大陆是否实际可达**。
> 两项任一失败 → **停止 Netlify 路线，保留已完成部分，转自有服务器方案**，不硬撑。

---

## 1. 本阶段做了什么（代码侧，已实测）

### 1.1 依赖准备

| 项 | 结果 | 证据 |
|---|---|---|
| `netlify-cli` | ✅ 安装为 devDependency，版本 **27.20.1**（要求 ≥ 27.17.0） | `npx netlify --version` → `netlify-cli/27.20.1 win32-x64 node-v22.22.2` |
| `@netlify/server` | ✅ 安装为 devDependency，版本 **0.1.6**（官方 SDK，提供 hooks 与类型） | `node_modules/@netlify/server/dist/main.d.ts` |
| Node 24 准备说明 | ✅ 已写（见第 3 节），**未改动你的全局 Node 环境**，本机仍是 22.22.2 | `node -v` 未变 |

### 1.2 新增/修改的文件（严格限定在"平台前提验证"范围）

| 文件 | 改动 | 是否碰数据库/业务路由 |
|---|---|---|
| `netlify.toml` | 新增：build=`npm run build`、publish=`web/dist`、`NODE_VERSION=24`；**明确注释禁止全量 SPA rewrite** | 否 |
| `netlify/server/index.ts` | 新增：复用现有 `buildApp`，通过 `probeOnly` 只挂 `/healthz`、`/api/v1/instance`、`/ws`；实现 `onStart`（建库+迁移+listen `process.env.PORT`）、`onHealthCheck`（复用 `/healthz` 的 DB 检查）、`onShutdown`（等 `drained` 后关服务与库）；`config` 声明 `path` 与 EA 约束 `scale:{min:0,max:1}` | 否（用现有 SQLite 仅为让 healthz 能跑，见边界说明） |
| `src/app.ts` | **加法式**增加 `probeOnly?: boolean` 选项：为 true 时提前返回，不注册业务路由/静态/manifest。默认 false，现有行为不变 | 否 |
| `.gitignore` | 增加 `.netlify/` | 否 |
| `scripts/netlify-local-probe.ts` + `npm run netlify:probe` | 新增：本地起精简探活服务并实测 | 否 |
| `docs/netlify-known-limitations.md` | 新增：独立的永久降级清单（含三项叠加评估与到期提醒明确结论） | 否 |
| `docs/netlify-readiness.md` | 第 3 章改为引用独立清单 | 否 |

**明确未做**：没有切 Postgres、没有改那 60 处 `.get()/.run()`、没有改 7 处事务、没有动限流计数、没有改前端冷启动逻辑。这些全部留给 N2/N3。

### 1.3 代码侧真实验证（本机 Node 22，不依赖 CLI/Node 24）

`npm run netlify:probe` 实测输出：

```
✅ /healthz 含 DB 与版本：HTTP 200，status=ok，db=ok，version=0.1.0
✅ WS 握手可达：HTTP 401（未带 Cookie，401 表示鉴权生效且路由存在）
N1.5 代码侧验证通过：/healthz 与健康检查正常，/ws 不带 Cookie 返回 401。
```

另单独验证只读接口与路由隔离：

```
instance status=200
body={"mode":"normal","lan":false,"version":"0.1.0","origin":"http://localhost:3123"}
auth/me status=404 (期望404)
```

结论：精简入口复用的 `buildApp({ probeOnly: true })` 正确提供 `/healthz`、`/api/v1/instance`（只读）、WS 401 三项能力，且业务路由确实不注册（隔离正确）。首页/manifest/静态在该精简模式下返回 404 是**预期设计**——真实部署时由 CDN 静态层提供。

---

## 2. 两项一票否决前提（需你在 Netlify 侧操作，我无法代劳）

> 说明：我没有你的 Netlify 账号与登录态，`netlify login` 需要你在浏览器完成授权；Node 24 升级也由你手动做（我不改全局环境）。因此下面两项必须由你执行，我把命令与判据写到可直接复制的程度。

### 2.1 前置：你先升级 Node 24（手动）

```bash
# 用 nvm（推荐，不影响系统 Node）
nvm install 24 && nvm use 24
node -v    # 必须显示 v24.x，否则 netlify dev 与构建会失败
```

Netlify Server 要求 Node 24+，`netlify.toml` 已设 `NODE_VERSION=24`，构建时平台也会校验。

### 2.2 前提①：确认 Server Early Access 资格

```bash
npx netlify login                    # 浏览器授权
npx netlify link                     # 关联到你的站点（或先 netlify init 新建）
```

在控制台确认：Team → Billing 为 credit-based 计划且 **Server 功能可见**；Free/Personal 计划的 `scale.max` 只能是 1（入口 config 已设为 1，合规）。

**判据**：若控制台看不到 Server 功能，或 `netlify dev` 报 "Server not available / plan not eligible" → **EA 资格不满足 → 停止 Netlify 路线**。

### 2.3 前提②：真实部署并拿到公网地址

```bash
npx netlify deploy --build           # 预览部署
npx netlify deploy --prod --build    # 正式部署，输出公网 URL
```

部署后在平台配置环境变量（**不要提交 `.env`**）：

```bash
npx netlify env:set SESSION_SECRET "<openssl rand -hex 32 生成>"
npx netlify env:set PUBLIC_ORIGIN "https://你的站点.netlify.app"
npx netlify env:set NODE_ENV production
npx netlify env:set DB_DRIVER sqlite      # N1.5 阶段保持 sqlite，仅验证平台前提
npx netlify env:set LAN_MODE false        # 公网生产必须 false
npx netlify env:set FORCE_HTTPS true
npx netlify env:set TRUST_PROXY false
```

> 配完环境变量需要**重新部署**才生效：`npx netlify deploy --prod --build`。

**探活**（把公网地址给我前先自测）：

```bash
PROBE_URL=https://你的站点.netlify.app npm run probe -- --local
```

判据：`/healthz` 200（status=ok, db=ok）、`/ws` 不带 Cookie 返回 401。静态资源与 manifest 在 N1.5 精简模式下由 CDN 提供，probe 的静态项可忽略。

### 2.4 需要你回传给我的两项结果

1. **公网地址**（例如 `https://xxx.netlify.app`）——我用它做后续 probe 与文档回填。
2. **手机实测大陆可达性结论**——用手机流量（4G/5G，不要用 WiFi 代理）打开该地址，回答：能打开吗？首屏耗时大概几秒？是否出现安装引导条？

---

## 3. 两项明确结论（不留给你判断）

### 3.1 三项叠加后，国内手机日常使用是否可接受

评估对象：诚实清单第 1 项（真离线）+ 第 6 项（大陆默认域名）+ 第 7 项（必有冷启动）。

**明确结论：**

- **只用默认 `*.netlify.app` 域名、不绑自有备案域名：不可接受，判定 Netlify 路线失败。** 理由：默认域名在大陆可能很慢或不可达，这是入口级的一票否决，无法靠任何代码缓解；叠加冷启动首开等待与离线不可读，"随手记"场景的手感会彻底坏掉。
- **绑定自有已备案域名、且大陆实测可达：可接受，但属于"降级可用"，必须在 UI 与文档明示，不能当作与自有服务器等价。** 冷启动与离线降级可用工程手段缓解到可接受，但前提是先解决大陆可达性。

完整判断依据与"降级可用"成立的四个必要条件见 [`docs/netlify-known-limitations.md`](netlify-known-limitations.md) 第 2 节。这也解释了为什么 N1.5 把"大陆实测可达"设为一票否决项。

### 3.2 到期提醒的功能降级

**明确结论：这是功能实质降级，不是等价迁移。Netlify 版本接受该降级，但必须做两件事；"到点必须被提醒"的强需求明确划归自有服务器版本，Netlify 版本不提供。**

1. 必须在设置页与文档明示"提醒仅在打开工作台时呈现，不打开不会被提醒"；
2. 必须实现缓解：PWA 通知授权后，页面处于打开状态时按到期时间触发浏览器内提醒；页面关闭后不保证触发。
3. 边界：要求"不打开应用也能收到系统级到点提醒"的功能，保留在自有服务器版本（可常驻定时器 + 服务端推送），Netlify 版本不承诺。

理由："到期提醒"的用户预期是到点主动告知，而"不打开就永远不会被提醒"违背该预期——即便代码本来就是"打开时才计算"，也不能因此算作等价通过。

### 3.3 限流落库的写放大方案（采纳你的护栏）

不采用"每请求写一行"。方案：**按 key + 时间窗口的单行累加（UPSERT）**。

- 表结构：`rate_counters(key TEXT, window_start INTEGER, count INTEGER, PRIMARY KEY(key, window_start))`，key = `IP + 路由类别`。
- 写入：单条 `INSERT ... ON CONFLICT(key, window_start) DO UPDATE SET count = count + 1`，一次请求最多一次 UPSERT，不产生逐请求多行。
- 预估写 QPS：以全局限流 100/min、注册 3/min 计，单活跃用户每分钟最多 ~2 次 UPSERT（全局桶 + 注册桶）；100 并发用户约 **3~4 写/秒**，远低于 Postgres 单实例能力。
- 清理策略：**不依赖常驻定时器**（缩容到零不可用）。采用"写入时顺带惰性清理"——每次 UPSERT 附带 `DELETE WHERE window_start < now - 2*window`，用一条 SQL 完成；不承担后台任务。窗口数据最多保留 2 个周期，表体积恒定。
- 若平台提供缓存能力且成本更低，可改用平台缓存计数替代；两种都满足"实例重启后计数不丢失"的验收测试。

---

## 4. 双 schema 三条护栏（N2 执行承诺，本阶段未开始）

按你的补充要求，N2 必须遵守，否则不进入 N3：

1. **schema 一致性测试**：新增测试逐表比对 `sqliteTable` 与 `pgTable` 的表名、列名、可空性、默认值、索引与唯一约束集合；任一不一致直接失败，纳入 `npm test`。
2. **60 处同步改异步按路由模块分批**：每批改完立即跑全量测试；专门补两类顺序敏感测试——"同请求内多步写读依赖"（防漏 await 导致静默乱序）与"并发同 clientOpId 幂等"（防并发重复写入）。
3. **7 处 `db.transaction()` 改异步事务**：明确 PG 隔离级别与现有 409 冲突语义的等价性（采用 `READ COMMITTED` + `clientOpId` 唯一索引），用测试证明冲突行为不变。

本阶段（N1.5）**未触碰**这些内容，基线 86/86 与 20/20 保持不变。

---

## 5. 四道门禁（真实输出）

| 项 | 结果 |
|---|---|
| `npm run typecheck` | **PASS** |
| `npm run build` | **PASS** |
| `npm test` | **86/86**（17 文件，未删未跳未放宽） |
| `npm run test:e2e` | **20/20**（9 文件） |
| `npm run doctor:netlify` | 通过 11 / 警告 6 / 失败 10（较 N1 的 7/6/14 改善，4 项转 PASS；剩余 10 项均为 N2+ 数据库与缩容改造，符合本阶段边界） |

---

## 6. N1.5 结论与下一步（严格按你的分期）

**N1.5 代码侧关卡：通过。** 平台前提关卡（EA 资格 + 大陆可达）：**待你在 Netlify 控制台与手机实测**。

- 两项**都通过** → 把公网地址回传给我，我进 **N2**（双 schema + 异步调用面 + PG 迁移 + 数据迁移脚本），按第 4 节三条护栏执行。
- 任一项**失败** → **停止 Netlify 路线**，保留 N1/N1.5 已完成部分（预检脚本、就绪报告、精简入口、配置、清单），转自有服务器方案（Docker/Caddy/pm2 路径完整保留，见 `docs/deploy-netlify.md` 待写时的备选章节与现有 README 部署章节）。

**N1.5 未通过前，不启动 N2。**
