# 第二大脑 · 个人工作台（S1–S6 全部交付）

本项目从单文件 `个人工作台.html` 升级为独立产品。已交付：S1 账号与隔离、S2 跨端同步、S3 P0 业务（Capture / 任务 / 记忆）、S4 今日聚合 / 习惯打卡 / 复盘 / 命令面板 / 导出导入 / 新手引导、S5 通知中心 / 主题实验室 / 语音输入 / 布局编辑器，以及 S6 手机配对 / PWA / 设计系统收口 / 性能门禁与 12 条自查。二维码由前端零依赖算法本地生成（内容为部署地址，失败兜底复制链接），PWA Service Worker 只缓存静态资源且按产物版本强制刷新。完整逐条证据见 `docs/selfcheck.md`。

## 1. 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 后端 | Node 20+ / TypeScript / Fastify 5 | 插件化、内置 schema 校验与日志钩子 |
| ORM | Drizzle（better-sqlite3） | 无二进制引擎；业务层不写方言 SQL，切 Postgres 只换 driver/dialect |
| 校验 | zod `.strict()` | 未知字段直接 400，从根上挡住 `user_id` 注入 |
| 认证 | Session + HttpOnly Secure SameSite=Strict Cookie | 服务端可即时撤销；WS 握手可复用 Cookie；前端不持 token |
| 密码 | argon2id（@node-rs/argon2） | 内存硬哈希；参数从 env 读 |
| 实时 | 原生 ws（S2 启用） | 按 user_id 分房间，不依赖外部服务 |
| 前端 | Vue 3 + Vite + TS | SFC 拆分；S1 只做登录/注册/账号页 |

## 2. 本地跑起来

```bash
cd E:/个人工作台/second-brain
cp .env.example .env
# 编辑 .env：把 SESSION_SECRET 换成至少 32 位随机字符串
npm install
npm run migrate
npm run seed          # 可选：创建演示邀请码 DEMO2026
npm run dev           # http://localhost:3000
npm run build         # 构建前端（含 SW 版本注入）并做后端类型检查
npm start             # 生产式启动（需先 build）
npm run perf          # 1000 条压测 + 同步索引 EXPLAIN 验证
npm run doctor        # 上线体检（本地模式：WARN 不算通过）
npm run doctor -- --deploy  # 部署强校验门禁（DNS/端口/证书升级为 FAIL）
npm run probe         # 部署后探活（/healthz、首页、manifest、静态资源、WS）
npm run lan           # 局域网试用模式：0.0.0.0 + 内网地址 + 本地二维码
npm run backup:drill  # 真实演练备份→恢复→数据一致
```

演示用户（可选）：`SEED_DEMO_USER=1 SEED_DEMO_EMAIL=demo@example.com SEED_DEMO_PASSWORD=Demo12345 npm run seed`。

## 3. 环境变量

全部变量及占位值见 `.env.example`。生产必须满足：

- `SESSION_SECRET` ≥32 字符且不是占位值；
- `PUBLIC_ORIGIN` 以 `https://` 开头；
- `FORCE_HTTPS=true`（若由反代终止 TLS，置 false 并设 `TRUST_PROXY=true`）。

密钥只从环境变量读取，源码与仓库不含任何真实密钥。

## 4. 已实现接口（前缀 `/api/v1`）

| 方法 路径 | 说明 |
|---|---|
| `POST /auth/register` | 邮箱+昵称+密码注册；密码 ≥8 位含字母数字；邀请码模式校验；注册后自动登录 |
| `POST /auth/login` | 登录并签发 Session Cookie；同 IP+邮箱 5 次失败锁 15 分钟 |
| `POST /auth/logout` | 撤销当前会话 |
| `GET /auth/me` | 当前用户与邮箱验证状态 |
| `GET /auth/sessions` | 本人有效会话列表 |
| `DELETE /auth/sessions/:id` | 撤销指定会话；非本人 id 返回 404 |
| `DELETE /auth/sessions/others` | 撤销其他所有设备会话 |
| `PATCH /auth/password` | 修改密码，其他设备会话失效 |
| `DELETE /auth/account` | 输入确认词 `DELETE` 注销账号（软删除 + 冷静期后物理删除） |
| `GET /invites/status` | 邀请码模式 / 邮箱验证状态 |
| `GET /sync?since=&limit=200` | 增量拉取，游标为 base64url(JSON{updated_at,id})，含软删除 |
| `POST /tasks` / `PATCH /tasks/:id` / `DELETE /tasks/:id` | 任务写入，带 `clientOpId` 幂等；同一字段并发改返回 409 冲突 |
| `POST /notes` / `PATCH /notes/:id` / `DELETE /notes/:id` | 记录写入，协议同上 |
| `GET /preferences` / `PUT /preferences` | 偏好读写，跨设备同步 |
| `POST /sync/resolve` | 冲突选择：`server` / `client` |
| `WS /ws` | 握手校验 Session Cookie，按 user_id 分房间；30s 心跳；`ready` / `change` / `pong` |
| `GET /healthz` | 健康检查 |
| `GET /today?date=` | 今日聚合：待办/逾期/完成、记忆、习惯打卡与连续天数、专注分钟、提醒 |
| `GET /review?days=7&date=` | 复盘：逐日节奏、总量、习惯完成率与连续天数（1–90 天） |
| `GET /commands?q=` | 命令面板：本人任务/记忆/习惯 + 快捷命令搜索 |
| `GET/POST/PATCH/DELETE /habits`、`/habit-checkins`、`/notifications` | 习惯、打卡、提醒的同步化 CRUD |
| `POST /habits/:id/checkin` | 习惯打卡/撤销；按 `clientOpId` 幂等，同一天只保留一条有效打卡 |
| `GET /export` / `POST /import` | 全量 JSON 导出/导入；导入重建 ID 并映射关联，重复导入不产生副本 |
| `GET /theme/presets` | 6 套预设主题（亮色/深色/墨绿米白/深蓝铜金/黑白极简/柔和莫兰迪） |
| `GET /theme` / `PUT /theme` | 读取/保存主题配置（存 `preferences.data.theme`，走同步协议广播）；字段 zod 严格校验 |
| `GET /theme/export` / `POST /theme/import` | 主题配置 JSON 导出/导入，便于备份与互换 |
| `GET /notification-center` | 通知中心：本人通知列表（未读在前、时间倒序）+ 未读计数；首次访问幂等补写欢迎通知 |
| `POST /notifications/scan` | 扫描当日到期未完成的任务生成提醒，`clientOpId` 含 taskId+date 幂等 |
| `GET /layout/modules` | 布局模块清单（8 个可排序模块及名称/图标） |
| `GET /layout` / `PUT /layout` | 读取/保存首页布局（`preferences.data.layout`，走同步协议广播）；8 模块排列 + 隐藏子集 zod 严格校验 |
| `GET /layout/export` / `POST /layout/import` | 布局配置 JSON 导出/导入 |
| `POST /pair/token` | 签发一次性配对链接（10 分钟、用后失效、只存 token 哈希；需登录） |
| `GET /pair/check?pair=` | 校验 token 是否有效，只返回 `{valid}` 或 `{valid:false,reason}`，**不返回任何用户数据、不签发会话** |
| `POST /pair/consume` | 登录后消费 token 建立配对标记（需登录；不改变数据归属） |
| `GET /pair/devices` / `DELETE /pair/devices/:id` | 本人已配对设备列表 / 撤销配对；他人 id 返回 404 |
| `GET /workspace` / `PUT /workspace` | 读取/保存工作台名称配置（`preferences.data.workspace`，走同步协议广播）；name ≤20 字符、去首尾空白、禁控制字符、zod strict |
| `POST /workspace/reset` | 恢复默认名「我的工作台」，同样走同步协议广播 |
| `GET /manifest.webmanifest` / `/manifest.json` | 动态 manifest：登录用户按自己的工作台名返回 name/short_name，未登录用默认名；theme_color/图标固定 |

统一错误结构：`{ code, message, details, requestId }`。

## 5. 测试

```bash
npm test                       # 全部测试
npm test -- auth               # 认证流程
npm test -- isolation          # 越权 404
npm test -- security           # 哈希、密钥、响应头、两套迁移
npm run test:e2e               # 真实 Edge 浏览器全链路实测（需本机装 Edge）
npm run typecheck              # 前后端类型检查
npm run build                  # 构建与类型检查
npm run perf                   # 1000 条压测 + 索引验证
```

测试文件：`tests/{auth,isolation,security,sync,ws,capture,import-legacy,s3,s4,s5,s5-layout,s6,doctor,lan-cookie,health,pair,workspace}.spec.ts`；浏览器实测 `e2e/{offline,s3,s4,s5,s5-remaining,s6,lan,pwa-pair,workspace-sync}.spec.ts`。`test:e2e` 用本机 Edge（可用 `EDGE_PATH` 覆盖），不下载浏览器、不调用外部服务；语音用注入的确定性 Mock Recognition 验证确认卡路径，无需真实麦克风。

## 6. 部署（一条命令）

先在 `.env` 设置正式域名：`DOMAIN=your.domain`、`PUBLIC_ORIGIN=https://your.domain`、新的 `SESSION_SECRET`。

```bash
DEPLOY_MODE=docker npm run deploy   # 默认路径：Docker + Caddy 终止 TLS
DEPLOY_MODE=pm2    npm run deploy   # 备用路径：裸机 pm2 守护
```

`deploy.sh` 顺序：体检（`doctor --deploy`）→ 拉取/安装 → 迁移 → 构建（含 SW 版本注入）→ 起服务 → `probe` 探活。任何一步失败立即停止并打印回滚命令。两条路径共用 `npm run migrate`、`npm run build`、`npm run backup`、`npm run probe`，迁移与备份方式完全一致。

- **Docker + Caddy（推荐）**：Caddy 终止 TLS 并自动申请证书，应用只监听 3000；`FORCE_HTTPS=false` + `TRUST_PROXY=true`，数据卷 `app-data`。
- **pm2（已实际验证）**：`npm run pm2:start` / `pm2:reload` / `pm2:stop`，配置见 `ecosystem.config.cjs`，日志在 `logs/`，开机自启用 `pm2 startup`。本机实测 `pm2-runtime` 前台启动后 `npm run probe -- --local` 五项全绿（含 WS 握手 401 鉴权生效）；Windows Git Bash 下 pm2 守护进程会随会话退出，服务器上 Linux 守护正常。
- **上线成功判据**是 `npm run probe` 全绿：本地 `/healthz`（DB 连通 + 版本）、首页、manifest、静态资源、WS 握手，以及 `PUBLIC_ORIGIN` 公网 HTTPS 可达且证书有效。本地 doctor 结果不能代替部署后探活。
- **体检分层**：`npm run doctor` 本地可跑，环境不适用的项标 ⚠️ WARN（**不是通过**）；`npm run doctor -- --deploy` 在服务器上把 DNS/端口/证书升为强校验，作为部署前置门禁。

HTTPS 必需：麦克风语音识别、Notification、Service Worker、Secure Cookie 都要求安全上下文（`localhost` 仅供开发）；境内服务器绑域名还需 ICP 备案。完整清单见 `docs/launch-checklist.md`。

### 局域网试用模式

```bash
npm run lan   # 绑定 0.0.0.0，打印所有内网 IPv4、终端二维码与 backups/lan-qr-*.png
```

页面常驻「局域网试用模式 · 非加密连接」提示，终端同步说明 PWA/语音/通知不可用、不要在公共 WiFi 使用。安全边界：只有显式 LAN 模式且 **TCP 真实对端**为私网（10/8、172.16/12、192.168/16、127/8、169.254/16、IPv6 ULA/链路本地）才去掉 Cookie 的 `Secure`；`X-Forwarded-For` 等请求头一律不采信；`httpOnly`、`SameSite=Strict`、限流、锁定、隔离、安全响应头全部不变；公网对端仍下发 `Secure`。默认不修改 `INVITE_ONLY`，终端会提示当前注册策略。

## 7. 迁移与备份

```bash
npm run migrate
npm run seed
npm run backup                       # backups/sqlite-<时间戳>.db；BACKUP_KEEP 默认保留 7 份
npm run restore -- backups/xxx.db    # 恢复前自动备份当前库
npm run backup:drill                 # 真实演练：备份→恢复→逐字段一致
```

定时备份：`deploy/wb-backup.timer`（systemd，每日 02:30，Persistent=true）或 `deploy/crontab.example`（cron 二选一），`Environment=BACKUP_KEEP=14`。日志轮转配置见 `deploy/logrotate.conf`。健康检查：Docker 内建 HEALTHCHECK 与 pm2 `autorestart` 均检查 `/healthz` 的 DB 与版本。

## 8. 目录结构

```
src/
  config.ts            环境变量校验
  app.ts / server.ts   Fastify 装配与启动
  db/                  Drizzle schema、连接、迁移执行器
  plugins/             auth / error / validate / security / ws
  routes/              auth / health / entities / capture / enhanced / dashboard（今日/复盘/命令/导出导入）/ theme（主题实验室）/ layout（布局编辑器）/ notifications（通知中心）；S6 配对与 PWA 为纯前端，无新增后端接口
  services/            auth / crypto / email / capture（中文解析）/ sync（游标、幂等、冲突合并）/ dashboard（聚合统计与导入）/ theme（预设与校验）/ layout（模块白名单与校验）/ notification（事件触发通知）
  repositories/        base（统一 user_id 归属过滤）
migrations/{sqlite,postgres}/0000_init.sql + 0001_sync.sql + 0002_s4.sql + 0003_pair.sql（S5 无新表；主题/布局复用 preferences、通知复用 notifications；0003 为手机配对 token，含手动回滚步骤）
web/                   Vue 3 前端；services/sync-client.ts（离线队列、WS、退避重连、偏好缓存）
                       views/{Home,Tasks,Notes,ReviewBoard}；components/{CaptureBar,TagPicker,TodayBoard,CommandPalette,DataTools,Onboarding,ThemeLab,NotificationBell,VoiceButton,ConfirmCard,LayoutEditor,QrPairing,StatePanel,...}
                       services/{parser,markdown}（本地解析 + 白名单 Markdown）/ theme（主题→CSS 变量、跟随系统/时段）/ voice（Web Speech 能力检测与中文识别）/ layout（模块编排归一化）/ qrcode（零依赖本地二维码）
                       styles/{base,components}.css（四级圆角/阴影、间距与字号阶梯、五态）；composables/useChunked.ts（长列表分片）
web/public/            manifest.json + icon-192/512.png + sw.js（静态缓存、版本化、强制刷新）
tests/                 vitest + supertest + ws
e2e/                   playwright-core 驱动本机 Edge 的真实浏览器实测
vitest.e2e.config.ts   独立 e2e 配置（单进程、90s 超时）
scripts/               migrate / seed / backup / restore / import-legacy（旧表一次性导入）/ perf（1000 条压测）/ stamp-sw.mjs（构建后注入 SW 版本）/ generate_icons.py（PWA 图标）
```

## 9. 本期范围与边界

- **已做**：S1 注册登录、会话管理、改密、注销、邀请码开关、限流锁定、统一错误与日志、安全响应头、迁移、备份恢复、部署；S2 同步公共列、`/sync` 复合游标、clientOpId 幂等、软删除传播、字段级合并与 409 冲突卡、WS 鉴权广播、偏好同步、离线队列与 30s 轮询；S3 Capture 中文解析、任务子任务/重复实例/排序/四象限/番茄钟、笔记标签/双链/Markdown 模板、旧表一次性导入脚本；S4 今日聚合、习惯打卡与连续天数、7/30 天复盘、命令面板、JSON 导出导入、提醒、首次引导；S5 主题实验室（6 套预设 + 自定义主色/强调色/背景/圆角/阴影/饱和度/字体/字号/行高/密度/明暗模式 + 实时预览 + 服务端保存 + 跨端同步 + 配置导入导出 + 动效开关/高对比/系统 reduced-motion）、通知中心（未读角标、按用户隔离、欢迎通知幂等、当日到期任务扫描提醒、点击标记已读）、语音输入（Web Speech 中文识别、结果只进确认卡、确认才写库、不支持时降级为文字录入）、布局编辑器（8 模块拖拽排序/显隐、即时预览、保存走 preference 同步、配置导入导出）；S6 手机配对（前端零依赖本地二维码 + 复制链接兜底）、PWA（manifest + 图标 + 版本化静态 SW + 安装/检查更新）、设计系统（四级圆角/阴影 + 间距字号阶梯 + 骨架/空/错误/离线/无权限五态）、长列表分片渲染、1000 条性能门禁与 `docs/selfcheck.md` 12 条逐条证据。
- **明确未做**：本期无未交付阶段。二维码配对、PWA、设计系统收口与性能门禁均已在 S6 交付。
- **S6 已知边界**：二维码内容固定为 `window.location.origin + '/'`（部署地址），不是带登录态的临时配对 token；生成失败只降级为复制链接。PWA 只在安全上下文（https / localhost）注册，`file://` 跳过；SW 只缓存静态资源，API/WS/SW 自身永不缓存；「检查更新」触发强制刷新。1000 条压测在本地内存库执行，前端分片为「加载更多」式窗口而非虚拟滚动；本期无附件上传功能。
- **S4 已知边界**：日期以服务端 UTC 日切片（前端传本地日期给 `/today`）；复盘按 `completed_at` / `created_at` 统计，导入只重建内容与关联、不保留原时间戳与原 ID；单次导入上限 2000 条且受 `MAX_RECORDS` 约束。
- **S5 已知边界**：主题存于 `preferences.data.theme`、布局存于 `preferences.data.layout`，写入用服务端当前行作 base（整块配置最后写入胜出，不做字段级 LWW）；颜色字段限定 hex、背景样式用枚举，拒绝任意 CSS 注入；通知是应用内中心（铃铛角标），未接浏览器系统通知 API；到期提醒由前端打开通知中心时触发扫描，非后台定时推送；语音依赖浏览器 Web Speech API（`zh-CN`），音频不上传不落库，不支持 Recognition 的浏览器隐藏麦克风入口并降级为纯文字录入；布局编辑器只编排首页 8 个固定模块，不新增自定义模块。
- **S3 已知边界**：标签与项目已进入 `/sync` 协议，但前端只消费任务/笔记，标签变更需下次刷新才反映到筛选；双链用 `[[笔记标题]]` 语法，服务端按标题反查 id；四象限由前端按优先级 + 日期计算；番茄钟固定 25 分钟，结束写 `pomodoros`；拖拽排序走 `/tasks/reorder` 持久化。
- 邮箱验证本期不真实发信，页面明确显示「邮箱验证暂未启用」；接口抽象已留在 `src/services/email.ts`。
- 注销本期执行软删除并撤销全部会话；后台物理删除任务在后续阶段的定时任务中接入。

## 10. 阶段自查结论

| 自查项 | 结论 |
|---|---|
| 1. A 登录态读 B 的资源 id 是否 404 | 是。`tests/isolation.spec.ts`、`tests/sync.spec.ts` |
| 2. 密码只有哈希、密钥来自 env | 是。`tests/security.spec.ts`，`argon2id`，`SESSION_SECRET` 强制 env |
| 3. 断网增删改与联网补写 | **已真实浏览器实测**。`npm run test:e2e`（`e2e/offline.spec.ts`）驱动本机 Edge：断网后新增 2 条 / 完成 1 条 / 删除 1 条 → 4 条进 `wb_offline_queue_v1` 且界面显示待同步 → 联网补写队列清零 → 服务端 A 仅 1 条、B 已软删、基线已完成 → 刷新后无重复、无 `local-` 残留。服务端幂等另由 `tests/sync.spec.ts` 覆盖 |
| 4. 手机端删除是否复活 | 不会。删除是软删除且参与 `/sync`，`tests/sync.spec.ts` 验证 `deleted:true` 传播；端到端 curl 复核通过 |
| 5. 双端同改是否静默丢数据 | 不同字段自动合并；同字段返回 409 与冲突卡，用户选择后才写，`tests/sync.spec.ts` 覆盖 |
| 6. WS 是否鉴权、是否串台 | 握手校验 Session Cookie，按 user_id 分房间；`tests/ws.spec.ts` 验证未认证拒绝与跨用户不串台 |
| 7. 换设备主题/布局是否自动套用 | **已实现并在真实浏览器验证**。主题写 `preferences.data.theme`、布局写 `preferences.data.layout`，均经 WS 广播；`e2e/s5.spec.ts` 在 Edge 中切换「深蓝铜金」→ 保存 → 刷新后深色背景与 `--primary` 仍保持；`e2e/s5-remaining.spec.ts` 验证布局置顶/隐藏保存后刷新保持 |
| 8. 未登录访问业务路由/API 分别被拦 | 是。前端 `/auth/me` 失败跳登录页；后端 `requireAuth` 返回 401 |
| 9. 拼接 SQL / 未校验输入 / 未转义输出 / 公开附件 URL | 没有。Drizzle 参数化、zod `.strict()`、Markdown 白名单、无附件功能；`tests/security.spec.ts` |
| 10. 375px 横向滚动与安全区 | 无横向滚动、`padding-bottom > 0`；`e2e/s6.spec.ts` 以 375×812 实测四个视图与登录页 |
| 11. 语音降级与确认卡 | 不支持 Recognition 时按钮不渲染；结果只进确认卡，点「存」才写库；`e2e/s5-remaining.spec.ts` |
| 12. 1000 条流畅与索引支撑 | `npm run perf`：sync100 平均 12.03ms、listAll 平均 16.54ms，`EXPLAIN QUERY PLAN` 命中 `tasks_sync_idx`；前端首屏只挂载 50 条 |

逐条完整证据、命令与实测修复记录见 [`docs/selfcheck.md`](docs/selfcheck.md)。

### 浏览器实测发现并修复的三个问题

1. **临时 ID 补写失败**：离线新建后立即删除，删除操作带的是 `local-` 临时 ID，服务端删不到、队列永远重试。已改为按队列顺序把临时 ID 映射为服务端真实 ID 再补写，并把"目标已被另一端删除（404）"视为完成。
2. **草稿补写后重复显示**：补写成功只丢队列、不替换本地草稿，刷新后同一任务出现两条。已统一写入结果处理：服务端记录回填本地草稿，避免重复。
3. **游标不推进 + 刷新空白**：服务端 `nextCursor` 为 null 时前端保留旧游标，导致每次全量拉取、toast 条数虚高；改为推进游标后又因无本地任务缓存导致刷新后历史空白。已补 `wb_tasks_v1` 任务缓存，并在缓存为空时强制全量拉取。
4. **写入后界面不刷新（S3 实测发现）**：Vue 3.4+ 的 computed 对同一数组引用不做下游通知，`computed(() => syncClient.tasks)` 在数组原地 push 后不会触发列表重渲染，必须手动刷新才看到新记录。已改为返回新数组副本，`e2e/s3.spec.ts` 专门断言"不刷新直接可见"。

## 11. S3 验收与新增接口

- `npm test` 42/42（S1 18 + S2 12 + S3 12）；`npm run test:e2e` 2/2（离线补写 + S3 界面）；`npm run typecheck`、`npm run build` 通过。
- 新增接口：`POST /api/v1/capture`；`GET/POST/PATCH/DELETE /tags`、`/projects`、`/task-tags`、`/note-tags`、`/pomodoros`；`GET /tasks/view`、`/notes/view`；`POST /tasks/reorder`、`/tasks/batch`、`/tasks/:id/complete`、`/tasks/:id/recurrence`、`/notes/:id/links`。
- 旧表导入：`npx tsx scripts/import-legacy.ts --file legacy.json --dry-run` 先看条数；确认后加 `--email <已注册邮箱>` 正式导入，重复执行按 `clientOpId` 幂等。
- 越权覆盖：`tests/s3.spec.ts` 对 complete / recurrence / links / reorder / batch / tag 更新全部用他人 id 断言 404，批量混入他人 id 整批 404。

## 12. S4 验收

- `npm test` 47/47（S1–S3 42 + S4 5）；`npm run test:e2e` 3/3（离线补写 + S3 界面 + S4 今日/复盘/命令面板）；`npm run typecheck`、`npm run build` 通过；本地库已应用 `0002_s4.sql`。
- S4 单测覆盖：今日聚合仅本人数据、习惯打卡幂等/撤销/再次打卡、他人习惯 404、复盘逐日与总量统计、命令面板隔离与参数越界、导出不含 `user_id` 且导入重建 ID 并重复幂等。
- S4 实测发现并修复两个真实问题：① 同一天撤销后再次打卡被全量唯一索引拦截，改为 `WHERE deleted_at IS NULL` 的部分唯一索引；② 导出文件带 `exportedAt` 字段导致导入被 `.strict()` 拒绝，导入契约显式接受该字段。另修复导入时空 `projectId`/`parentId` 被误判为非法引用。

## 13. S5 验收（通知中心 + 主题实验室）

- `npm test` 52/52（S1–S4 47 + S5 5）；`npm run test:e2e` 4/4（离线补写 + S3 + S4 + S5 真实 Edge）；`npm run typecheck`、`npm run build`、`npm run migrate` 通过（S5 无新表）。
- S5 单测覆盖：6 套预设与主题默认读取、主题写入偏好实体并反映到 `/sync`、非法颜色/越界字号/注入字段被 zod strict 拒绝、用户隔离、配置导出导入到新账号、通知欢迎幂等与未读计数、到期提醒仅本人且重复扫描幂等、非法日期 400。
- S5 实测发现并修复两处：① 注册即写欢迎通知会污染 S2 游标分页基线（注册后 `/sync` 期望恰好 3 条任务），改为首次访问通知中心时以固定 `clientOpId` 幂等补写；② 到期扫描的日期正则只校验格式，`2026-11-31` 这类不存在的日期被放行，补 `toISOString` 回环校验后返回 400。
- 主题通过 CSS 变量落地（字号缩放、行高、密度间距、圆角、阴影、动效开关、高对比、系统/时段明暗），桌面与手机共用同一套 token；`prefers-reduced-motion` 下强制关闭过渡。

## 14. S5 验收（语音输入 + 布局编辑器）

- `npm test` 56/56（S1–S4 47 + S5 主题/通知 5 + 布局 4）；`npm run test:e2e` 7/7（离线补写 + S3 + S4 + S5 + S5-remaining 3 项真实 Edge）；`npm run typecheck`、`npm run build`、`npm run migrate` 通过（S5 无新表）。
- 后端新增 `src/routes/layout.ts` + `src/services/layout.ts`：8 模块白名单、order 必须全排列且不重复、hidden 为子集、zod strict 拒绝注入字段；读写走 `preferences.data.layout` 并由 preference 实体广播 WS；配置导出导入到新账号一致。
- 前端新增 `services/voice.ts`（Web Speech 能力检测 + 中文识别 + 错误文案）、`components/VoiceButton.vue`（不支持时不渲染、录音波形反馈）、`components/ConfirmCard.vue`（结果只进草稿、点「存」才提交）；`CaptureBar.vue` 集成确认卡与「重新识别」。`services/layout.ts` + `components/LayoutEditor.vue` 实现拖拽排序 / 上下移 / 显隐 / 即时预览 / 保存同步 / 恢复默认；`Home.vue` 按保存顺序渲染模块并过滤隐藏项；`App.vue` 加载布局并在跨端 change 时自动套用。
- 实测发现并修复：① 布局 e2e 断言误把末位模块当首位、且未等异步加载完成 —— 改为连续上移到首位并等 `data-loaded`；② 语音 Mock 把 `isFinal` 放错层级导致只走 interim 分支、确认卡不出现 —— 修正为结果项级 `isFinal`；③ 顺带修复 s4 e2e 切到复盘页后立即 `count()` 的竞态，改为 `expect.poll` 等待渲染。
- 语音不上传音频、不落库原始录音；仅识别最终文本进确认卡。布局只编排首页 8 个固定模块，隐藏模块仍保留数据。

## 15. S6 验收（配对 / PWA / 视觉性能 / 交付）

- `npm test` **61/61**（原 56 + S6 新增 5）；`npm run test:e2e` **11/11**（新增真实 Edge 4 项：本地二维码扫码内容=部署地址、PWA 静态资源与 SW 注册、375px 四视图无横向滚动、60 条分片渲染与空态）；`npm run typecheck`、`npm run build`、`npm run migrate`、`npm run perf` 通过。
- **手机配对**：`web/src/services/qrcode.ts` 是零依赖 QR Model 2 编码器（byte 模式 / 纠错级别 M / 版本 1–10 / 掩码评分），把 `window.location.origin + '/'` 画到 canvas；`QrPairing.vue` 提供复制链接兜底。已用独立二维码解码器交叉验证短链接、长链接与中文内容均可正确还原。
- **PWA**：`web/public/manifest.json`（standalone / 主题色 / 192+512 图标）、`scripts/generate_icons.py` 生成图标、`sw.js` 只缓存静态资源且 API/WS/SW 自身绕过缓存；`scripts/stamp-sw.mjs` 在构建后按产物哈希注入 `BUILD_ID`，版本变化清理旧缓存并支持「检查更新」强制刷新。主题变化时同步更新 `theme-color`，浏览器支持时显示「安装到桌面」。
- **视觉与五态**：`web/src/styles/{base,components}.css` 收口四级圆角/阴影、间距与字号阶梯；`StatePanel.vue` 提供骨架 / 空 / 错误 / 离线 / 无权限五态，任务与记忆页按状态切换；`useChunked.ts` 让长列表首屏只挂载 50 条任务 / 30 条记忆。
- **实测发现并修复**：① 二维码 RS 交织条件写反，短块占位字节被推入结果导致扫不出来 —— 改为 `j >= numShortBlocks`；② `closeBundle` 早于 public 复制，SW 版本号未注入 —— 改为构建后脚本注入并用 `replaceAll` 避开注释占位符；③ `<script setup>` 里用普通变量声明模板 ref，二维码永远降级为复制链接 —— 改为 `ref<HTMLCanvasElement | null>`；④ `useChunked` 的 `watch` 立即求值导致 `filtered` TDZ 运行时错误 —— 把创建时机移到 `filtered` 之后；⑤ e2e 多视图请求触发 100/min 全局限流，429 被误判为错误态 —— 测试环境提高 `GLOBAL_PER_MIN`（生产默认不变）。
- 12 条自查逐条实测（问题、结论、测试文件、运行命令、修复记录）见 [`docs/selfcheck.md`](docs/selfcheck.md)。

## 16. 阶段 2 验收（PWA 安装闭环 + 一次性配对 token）

- `npm test` **80/80**（阶段 1 基线 76 + 新增 `tests/pair.spec.ts` 4 条：只存哈希/check 不返回用户数据/一次性与过期与撤销/设备列表归属与 zod strict）；`npm run test:e2e` **16/16**（新增 `e2e/pwa-pair.spec.ts` 4 条）；`npm run typecheck`、`npm run build` 通过，`npm run migrate` 应用 `0003_pair.sql`。
- **PWA 安装闭环**：`InstallGuide.vue` 按平台分支——Android Chrome / 桌面用 `beforeinstallprompt` 原生按钮，iOS Safari 显示内联 SVG 图文步骤（分享 → 添加到主屏幕），standalone 或不支持的浏览器完全不显示；关闭后 7 天内不再打扰（`wb_install_dismiss_v1`）。`index.html` 补 `apple-mobile-web-app-title` 与 `apple-touch-icon`，manifest 主题色/背景色对齐 D 版冷灰绿。
- **离线兜底**：`sw.js` 对导航请求回退到缓存的 index.html 并注入 `window.__WB_OFFLINE__=1`，页面显示「当前离线」提示条；未缓存过则显示静态离线页。**API / WS / SW 自身从不进入缓存**，改动只涉及导航与静态资源。
- **检查更新**：`__wbPwaUpdate()` 返回是否有新版本，UI 明确提示「发现新版本」或「已是最新版本」，新 worker 接管后强制刷新一次。
- **一次性配对 token**：新增 `0003_pair.sql`（`pair_tokens`：user_id/token_hash/device/paired_device/paired_user_id/created_at/updated_at/deleted_at/used_at/expires_at/revoked_at，只存 sha256 哈希、通用 SQL 可切 Postgres、文件内含手动回滚步骤）。接口 `POST /pair/token`（10 分钟有效、用后失效）、`GET /pair/check`（**不返回用户数据、不签发会话**）、`POST /pair/consume`（需登录才建立标记）、`GET|DELETE /pair/devices`。配对面板有「一次性配对」与「纯地址」双模式，扫码落地显示邀请横幅，登录/注册后自动消费。
- **安全红线**：配对 token **不等于登录态**——`check` 不下发 Cookie、不返回任何用户数据；`consume` 必须已登录；已使用/过期/撤销的 token 全部拒绝；配对只标记关系，**数据仍严格按各账号 user_id 隔离**，实测手机账号在配对后 `/sync` 仍为空。
- **实测发现并修复**：① 首次把 agent 工厂当实例调用导致 pair 单测全挂 —— 修正 register 签名；② 撤销未使用 token 本应成功却断言 404 —— 改为 200 并验证 check 变 `PAIR_REVOKED`；③ App.vue 误挂载两次 InstallGuide 导致 e2e strict 模式命中两个元素 —— 删除重复挂载；④ 旧 s6 配对用例假设默认纯地址二维码 —— 改为先切到「纯地址」模式再断言；⑤ `cashe.put` 边界复核确认 SW 只缓存 index.html 与静态资源，未缓存任何 API。
- 逐条证据与「需要我手动完成」清单见 [`docs/stage2-delivery.md`](docs/stage2-delivery.md)。

## 17. 阶段 3 验收（工作台名称自定义 + 同步缺口补齐）

- `npm test` **86/86**（阶段 2 基线 80 + 新增 `tests/workspace.spec.ts` 6 条：默认/写入/去空白、zod strict 拒绝未知字段与超长与控制字符、跨用户隔离、reset、动态 manifest 登录/未登录分支、文件名清洗）；`npm run test:e2e` **20/20**（新增 `e2e/workspace-sync.spec.ts` 4 条）；typecheck / build 通过。
- **工作台名称单一来源**：数据复用 `preferences.data.workspace`（**不新开表、不新写同步协议**），接口 `GET/PUT /workspace` + `POST /workspace/reset` 走既有 preference 实体同步与 WS 广播。前端 `web/src/services/workspace.ts` 提供 `displayName` / `displayEmoji` / `pageTitle` / `safeFileName` / `exportFileName` 单一来源，覆盖侧边栏品牌、移动端顶栏、document.title、登录/注册/引导文案、导出文件名、命令面板、空状态。实测 **A 改名后 B 不刷新即可见**（brand 与 document.title 均更新，e2e 断言）。
- **动态 manifest**：`GET /manifest.webmanifest` 按登录用户返回 `name=<工作台名> · 个人工作台`、超 12 字符截断的 short_name；未登录用默认名。index.html 的 manifest 链接改指动态端点，apple-mobile-web-app-title 登录后被 JS 覆盖。**局限**：安装那一刻浏览器固化 manifest，装后改名不会自动更新已装图标名——iOS 需删除图标重新「添加到主屏幕」，Android 需移除图标重装，设置面板与文档均已提示。
- **输入安全**：名称 zod strict（≤20 字符、去首尾空白、禁控制字符与换行、拒未知字段、`user_id` 不接受客户端传）；尖括号、超长、控制字符在前端实时校验拦截；导出/备份文件名经 `safeFileName` 去路径穿越与 Windows 非法字符。e2e 覆盖 `<script>`、`../`、400 字符输入不产生脚本执行与非法文件名。
- **通用名 vs 应用内自称**：应用内自称统一用工作台名（`displayName`）；产品通用名 `PRODUCT_NAME='拾光 · 知识'` 只作为服务层常量保留，不出现在任何显示位。全局检索证明应用显示位无写死旧名。
- **同步缺口补齐**：①切后台主动断 WS 省电，回前台**先 HTTP 增量补齐 → flush 本地队列 → 再重连 WS**（避免回前台仍见旧数据），补齐 N 条时提示「回到前台，已补齐 N 条更新」；②WS 断线顶栏显示「实时同步已暂停 · 正在重试」，区分网络断开与 WS 重连；③新增桌面窗口 focus 主动 pull，30s 轮询兜底；④`/auth/sessions` 已接入设置页并显示「N 台在线」与可读设备名，可撤销单台；⑤冲突卡显示两端内容摘要（标题+时间+来源设备）；⑥离线队列可展开看到每条明细（方法/路径/标题/时间/重试次数/失败原因），可单条重试或丢弃。
- **端到端可见性证据**：`docs/sync-verification.md` 写明三条触发路径（WS change / 焦点刷新 / 30s 轮询）、各场景实测延迟量级（局域网跨端约 270ms，无需手动同步）、三种边界场景（切后台/杀进程/飞行模式）的真实表现与可复现命令。
- **实测发现并修复**：① 文件名清洗 `../etc/passwd` 初版残留前导 `..` —— 补 `^[.\s]+` 去除；② e2e 使用 `toHaveText` 但项目未配 jest-dom —— 改用 `waitForFunction` 轮询；③ 安全测试输入 `<script>` 超 20 字符先命中长度提示 —— 校验顺序调整为尖括号优先；④ 工作台入口在「更多」tab 而非默认首页 —— e2e 先切 tab 再开面板。
- 逐条证据与「需要我手动完成」清单见 [`docs/stage3-delivery.md`](docs/stage3-delivery.md)；同步核验见 [`docs/sync-verification.md`](docs/sync-verification.md)。
