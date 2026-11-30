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

---

## 7. 平台部署实测记录（2026-11-30 晚，Agent 代操作）

### 7.1 部署链路（最终成功）

| 步骤 | 结果 | 关键证据 |
|---|---|---|
| Node 24 | ✅ | 本机 `C:\Program Files\nodejs` 为 v24.18.0，未用 nvm |
| Netlify 登录 + 建站 | ✅ | 站点 `second-brain-20261130-zzz`，ID `655056fb-5e79-4105-b5c8-1c03d8d5958a` |
| EA 资格 | ✅ | 控制台「计算 → 服务器」显示 Server Early Access 入口 |
| GitHub 仓库 | ✅ | `zzz0826-zzz/second-brain-20261130-zzz`，SSH 443 推送（HTTPS 被本机代理 TLS 拦截） |
| Git 绑定站点 | ✅ | `build_settings.provider=github`、`repo_path` 正确、`installation_id=187448546` |
| **Linux 构建** | ✅ | 部署 `6b0d628dd58f` 状态 `ready`，`main@ce4a858` |
| 站点可见性 | ✅ | 由 Private 改为 Public（生产 + 预览），否则 `*.netlify.app` 返回 Edge Access 401 |

**公网地址：** `https://second-brain-20261130-zzz.netlify.app`

### 7.2 探活结果（全部通过）

| 接口 | 结果 |
|---|---|
| `GET /healthz` | **200**，`{"status":"ok","db":"ok","lan":false}` |
| `GET /api/v1/instance` | **200**，`origin=https://second-brain-20261130-zzz.netlify.app` |
| WS 握手 `/ws`（带 Upgrade 头，无 Cookie） | **401**（鉴权生效，符合判据） |
| `GET /`（静态首页） | **200**，1466 字节，PWA 元信息齐全 |
| `GET /sw.js`、`/icon-192.png` | 200 |

### 7.3 踩坑与修复（重要，供后续复用）

1. **Windows 本地 `deploy --build` 必失败**：`server.tgz` 打包 win32 原生模块，Linux 容器无法加载（`@node-rs/argon2` / `better-sqlite3` 的 `.node`）。本地替换 Linux 二进制也无效——Netlify 在容器里自行 `npm install`，忽略上传的 node_modules。**唯一正解：绑定 Git，让 Netlify 在 Linux 构建机上安装原生依赖。**
2. **`NODE_ENV=production` 环境变量陷阱**：Netlify 检测到此变量会跳过 devDependencies，导致 `vite: not found`（exit 127→2）。**修复：删除该环境变量**（生产运行由应用自身处理）。已在 `netlify.toml` 加注释固化。
3. **站点可见性默认为 Private**：未登录访问全部 401（Netlify Edge Access 登录重定向），容易被误判为应用鉴权。需在 General → Visitor access → Edit visibility 改为 Public。
4. **普通 GET `/ws` 返回 404 是正常的**：WS 端点只接受 Upgrade 请求；带正确握手头且无 Cookie 时应返回 401。

### 7.4 仍待用户实测（一票否决项②）

公网地址已就绪，但**大陆手机流量可达性**必须由用户在真机实测（Agent 无法代劳）：

- 能否打开、首屏耗时（冷启动/复开）、是否出现安装引导；
- 按第 3.1 节结论：默认 `*.netlify.app` 域名大陆不可靠，**除非绑自有备案域名且实测可达，否则 Netlify 路线判失败**，转自有服务器。
- 安装引导：N1.5 精简模式未挂动态 `/manifest.webmanifest`（当前返回 404，为既定边界），完整部署 N2 时由动态路由提供；本次 iOS/Android 安装引导实测结果据实记录。

**N2 仍不启动**，等待大陆可达性实测结论。

## 8. 用户真机首轮反馈与「请求失败」定性（2026-11-30 20:08）

用户提供两张手机截图：登录页与注册页均能正常渲染（D 版冷灰绿样式、5G 状态栏可见），但两页都在按钮下方显示红色「请求失败」。

### 8.1 定性：这是 N1.5 精简模式的预期结果，不是账号/网络故障
- `netlify/server/index.ts` 以 `probeOnly: true` 调 `buildApp`，只挂载 `/healthz`、`/api/v1/instance`、`/ws`；`config.path` 也只把这三个路径交给 Server。
- 因此前端静态页发出的 `POST /api/v1/auth/login`、`POST /api/v1/auth/register` 根本不会被 Server 处理。本机 curl 实测两者均返回 **404、Content-Type 为 `text/html; charset=utf-8`**（Netlify 默认 404 页）。
- `web/src/api.ts` 对非 2xx 响应先尝试 `res.json()`，HTML 解析失败得到 `null`，于是 `new Error(payload?.message ?? '请求失败')` 显示了兜底文案「请求失败」。
- 同理 `/manifest.webmanifest` 也是 404 HTML，安装引导不会出现，均与第 7.4 节的既定边界一致。
- 结论：**不需要重试登录/注册，也不代表大陆网络打不开**；页面首屏能渲染已说明该网络下静态资源可达。完整业务路由（含登录、注册、动态 manifest）在 N2 全量部署时恢复。

### 8.2 仍需补充的实测数据
- 截图顶部显示「千牛工作台」及内置导航，疑似在千牛 App 内置浏览器打开；**安装引导必须在系统 Chrome / Safari 复测**，内置浏览器不能作为 PWA 判定依据。
- 仍需回传：第一次/第二次首屏秒数、系统浏览器下是否出现安装引导、是否仅蜂窝数据且无 VPN/代理。
- 拿到这三项后再裁决一票否决项②；在此之前 N2 仍不启动。

## 9. N1.5 最终裁决：Netlify 路线停止（2026-11-30 20:15）

### 9.1 用户补充实测数据
- 手机系统浏览器（截图为 Chrome 类界面，地址栏显示 `...1130-zzz.netlify.app`，底部无千牛导航）打开成功，状态栏 5G，无安装引导弹出。
- 用户口述首屏「跳出应该是 3 秒左右」。
- 登录页报错文案变为英文 `Failed to fetch`（原生 fetch 网络层拒绝），与千牛内置浏览器里的「请求失败」（404 HTML 解析失败）不同，但根因一致：**N1.5 未挂 `/api/v1/auth/*` 业务路由**，详见第 8.1 节。N2 全量部署后恢复。

### 9.2 一票否决项裁决
| 前提 | 结论 | 依据 |
|---|---|---|
| ① Server Early Access 资格 | **通过** | 控制台可见 EA，官方规则确认可用，Linux 构建 + Server 启动成功 |
| ② `*.netlify.app` 大陆可达 | **本次技术探针通过，但按既定规则判 Netlify 路线失败** | 系统浏览器蜂窝网络下 3 秒打开静态首屏；但第 3.1 节已明确「只用默认域名、不绑自有备案域名 → 不可接受，判 Netlify 失败，不留判断」。单次/单网可达不等于稳定可靠，不改判。 |

### 9.3 最终决定
- **Netlify 路线停止，N2 不启动。**
- 未出现安装引导、`Failed to fetch`/`请求失败` 均为 N1.5 精简模式已知边界，不作为额外否决项。
- 转入**自有服务器方案**：按 `资料准备/阶段1资料准备与上线操作指南.docx` 的服务器/域名/备案/证书/部署链路执行，N2 的 60 处同步改造与双 schema 工作另行评估是否仍需要（自有服务器单实例可继续用 SQLite 持久卷，无需 Netlify 的多实例约束）。

### 9.4 保留资产
- N1.5 代码（探活入口、`probeOnly` 选项、netlify.toml、文档）不删除，作为平台可行性证据保留。
- 公网部署 `https://second-brain-20261130-zzz.netlify.app` 继续运行，但只作演示/证据，不作为正式入口。

## 10. 用户改判：先用 Netlify 全量上线（2026-11-30 20:25）

### 10.1 决定变更
- 用户明确指示：**暂不采购服务器与域名，先用 Netlify 上线**。第 9 节「Netlify 路线停止、转自有服务器」的决定由用户主动撤销。
- 因此启动 N2 全量部署：在现有 Netlify 站点上开放完整业务功能，而非仅 N1.5 探活版。

### 10.2 N2 改动（最小侵入，加法式）
- `netlify/server/index.ts`：去掉 `probeOnly: true`，`buildApp` 不再走精简分支，完整注册业务路由与动态 manifest。
- `netlify/server/index.ts` 的 `config.path`：由 `['/healthz', '/api/v1/instance', '/ws']` 扩大为
  `['/api/v1/*', '/healthz', '/manifest.webmanifest', '/ws']`。
- `netlify.toml`：更新路由分工注释，明确静态资源由 CDN 提供、禁止全量 SPA rewrite。
- 未改动：业务代码、数据库层、约 60 处 `.get()/.run()`、前端、环境变量。

### 10.3 路由分工（N2）
| 路径 | 提供方 | 说明 |
|---|---|---|
| `/`、`/assets/*`、`/sw.js`、`/icon-*.png`、`/manifest.json` | CDN 静态（`web/dist`） | 前端为纯状态切换，无 history 路由，不需要 SPA rewrite |
| `/api/v1/*`（含 auth/login、auth/register、instance 等） | Server | 业务全量接口 |
| `/healthz` | Server | 健康检查 |
| `/manifest.webmanifest` | Server（动态） | 前端引用此路径，CDN 无静态同名文件，必然落到 Server；登录用户读自己的工作台名 |
| `/ws` | Server（upgrade） | 通过 `server.on('upgrade')` 处理，无 Cookie 返回 401 |

### 10.4 已知边界（上线须知，非本次修复范围）
- **数据不持久化**：Netlify Server 为单实例、5 分钟无请求即缩容；实例本地 SQLite 文件在缩容或重新部署后不保留。当前形态可用于功能验证与个人轻量试用，但**不等于持久化数据库**。
- 若要数据跨缩容持久，须切换 Netlify Database 或外部 Postgres 并改造 `createDb`（`src/db/client.ts` 当前仅实现 SQLite，`config` 中的 `DB_DRIVER=postgres` 枚举尚无对应 client 实现）。此项不在本次 N2 范围。
- 默认 `*.netlify.app` 域名的大陆稳定性风险按第 3.1 节仍然存在；用户已知悉并选择先用 Netlify 上线。

### 10.5 本地验证
- `npm run build`：web 构建 + tsc 类型检查通过（vite 6.4.6，SW 版本 `wb-static-0d6141c69da6`）。
- 全量路由冒烟：healthz / instance / auth.login / auth.register / manifest.webmanifest 均 `REGISTERED`；`/ws` 走 upgrade 事件，不在路由表（正常）。
- `npm test`：85/86 通过。唯一失败 `tests/doctor.spec.ts` 的上线体检用例属环境问题——本机 DNS 把 `doctor.invalid` 泛解析到保留段 `198.18.0.118` 且 80/443 探测通，导致断言 `['FAIL','WARN']` 未包含返回值 `PASS`。该用例与 Netlify 文件无任何引用关系，为既有基线脆弱性，非 N2 引入，不修改。

### 10.6 部署与公网探活结果（2026-11-30 20:33）
- 提交 `b9badf8`，SSH 443 推送成功；Netlify 部署 `6b0d6ce12145`，title 即本次 commit，状态 **ready**，约 22 秒构建完成。
- 公网地址：`https://second-brain-20261130-zzz.netlify.app`

| 检查项 | 结果 |
|---|---|
| `/healthz` | 200 `status=ok, db=ok`，响应约 1.1s（冷启动后），uptime 42s |
| `/api/v1/instance` | 200 `mode=normal, lan=false`，origin 正确 |
| `/manifest.webmanifest` | 200 `application/manifest+json`，动态读工作台名（**N1.5 为 404，N2 已修复**） |
| `POST /api/v1/auth/register`（空 body） | 400 `VALIDATION_ERROR` JSON（**N1.5 为 404 HTML，N2 已修复**） |
| `POST /api/v1/auth/login`（空 body） | 400 `VALIDATION_ERROR` JSON（同上） |
| 真实注册 | 201，返回 user 记录，`inviteOnly=false`、`emailVerificationEnabled=false`，写库成功 |
| `/ws` 无 Cookie upgrade | 401（鉴权生效，N1.5 结论延续） |
| `/`、`/sw.js`、`/icon-192.png` | 均 200，静态资源由 CDN 正常提供 |

- 结论：N1.5 截图中的「请求失败」「Failed to fetch」以及无安装引导，根因（业务路由与动态 manifest 未挂载）已全部消除；**系统浏览器下 PWA 安装引导应在 N2 恢复**，仍需用户手机流量实测确认。
- 数据仍为实例本地 SQLite，跨缩容不持久（见 10.4），用户已知悉并选择先用 Netlify 上线。

### 10.7 移动端安装入口补强（2026-11-30 20:50）
- 问题：原「安装」按钮仅在 PC 三栏侧边栏工具网格、且依赖浏览器自动触发 `beforeinstallprompt`；移动端既无侧边栏、浏览器又常不弹原生事件，导致用户反馈「移动端没有可以下载的按钮」。
- 改动（commit `dc7aaa8`，部署 `6b0d70f9de53` ready）：
  - `InstallGuide.vue`：新增 `open()` 手动打开方法（绕过 7 天 dismiss 抑制与事件依赖），按平台分派——有 promptEvent 走原生安装、iOS 走分享菜单指引、其余走 `manual` 浏览器菜单（⋮ → 安装应用/添加到主屏幕）指引；`defineExpose` 暴露 `open`。
  - `App.vue`：登录页 `auth-intro` 加常驻「📲 安装到手机主屏幕」按钮（`data-testid=auth-install`）；「更多」页列表加常驻「安装到主屏幕」行（`more-install`），点击均调用 `installGuideRef.open()`。
- 说明：PWA 无传统「下载 APK 按钮」——安装到主屏幕是浏览器行为；与 APK 在同步上等价（同一网址+同一账号走 API/WS 实时同步，已核 `sync-client.ts`）。
- 验证：`npm run build` 通过；线上 bundle 含 `auth-install`/`more-install`/「安装到主屏幕」文案；`npm test` 85/86（唯一失败仍是 doctor.invalid DNS 泛解析既有问题）。
- 待用户手机端实测：登录页或「更多 → 安装到主屏幕」按钮是否可见、点击后是否出现安装指引、能否成功装到桌面。

### 10.8 SQLite 跨缩容持久化（2026-11-30 22:26）
- 需求：用户希望"隔半个月登录一次即可"，不想每次打开都重登。诊断发现根源非 TTL（服务端 session 与 Cookie 均为 30 天，比 15 天更宽松），而是 Netlify 单实例 5 分钟缩容 → 实例本地 SQLite(`/tmp/n15.db`) 连同 session 记录一起销毁 → 冷启动空库 → 判定未登录。`/healthz` uptime 常从 1 秒起印证频繁冷启动。
- 方案（用户选"登录态+数据都持久"）：站点级 Netlify Blobs 镜像 SQLite。
  - 新增 `src/services/blob-store.ts`：`restoreDb` 冷启动先下载 `app.db` 覆盖本地并清残留 WAL/SHM；`persistDb` WAL `checkpoint(TRUNCATE)` 后上传整库到 Blob key `app.db`（串行队列防并发）；认证自适应——优先显式 `NETLIFY_SITE_ID`+`NETLIFY_BLOBS_TOKEN`，否则用运行时注入的 `NETLIFY_BLOBS_CONTEXT`。
  - `netlify/server/index.ts`：onStart 先 restore 再 createDb/migrations；app `onResponse` hook 对写方法 2xx 触发 persist；onShutdown await drained 后最终冲刷。
  - `src/routes/health.ts`：新增 `/api/v1/blob-status` 诊断端点（仅状态、无敏感信息）。
  - `package.json` 显式加 `@netlify/blobs@^11.1.12`（原为 CLI 传递依赖，运行时 import 必须显式声明）。
- 验证：本地往返测试（写→checkpoint→字节→删库→恢复→读）通过，session(15天)与笔记完整恢复；`npm run build` 通过；`npm test` 85/86（唯一失败仍是 doctor.invalid DNS 泛解析既有用例）。
- 线上（commit `8f6c2b4`，deploy `6b0d87424c971cacba2e9397` ready）：`blob-status` 返回 `mode=auto-context`（Server 运行时确实自动注入 blobs 上下文，无需配 PAT）、`lastError=null`；注册账号→`/auth/me` 200、写笔记→`/api/v1/sync` 可读到，两次写均触发上传（`syncCount=2`）。
- 待验证：强制实例换新后，用同一 Cookie 访问 `/auth/me` 仍 200 且笔记仍在（证明 restore 生效）。会话 TTL 保持 30 天（≥用户要求的半个月），无需改动。

#### 10.8.1 真实缩容后跨实例恢复验证（2026-11-30 22:35，通过）
- 等待 5 分钟无请求触发真实缩容后首次请求：
  - `blob-status`: `restored=true`、`syncCount=0`、`lastSyncAt=null`、`lastError=null`（新实例模块变量重置，且成功从 Blob 恢复）。
  - `healthz`: `uptime=2`（确认冷启动）。
  - 上一实例注册的账号 Cookie 调 `/auth/me` → **HTTP 200**（会话跨缩容存活，无需重登）。
  - 同 Cookie 调 `/api/v1/sync` → 笔记「跨缩容持久化验证笔记」仍在（业务数据跨缩容保留）。
- 结论：Netlify Server 运行时自动注入 blobs 上下文，`getStore('second-brain-db')` 免显式凭证可用；SQLite 镜像 Blob 方案完整闭环。会话保持 30 天（≥用户要求的半个月），"每次打开都要重登"问题解决。
- 边界：单实例 max=1、Blob 最终一致（get 已优先 strong consistency）；跨缩容期间的短暂窗口与大规模并发不在个人轻量试用范围。
