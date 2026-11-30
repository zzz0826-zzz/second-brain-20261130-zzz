# 12 条自查逐条实测（S6 交付）

执行环境：Node 22 / Windows，浏览器为真实 Microsoft Edge 无头模式（`playwright-core`，不下载浏览器、不调用外部服务）。
最后一次全量执行时间：2026-11-30。

统一验收命令（一次跑完）：

```bash
npm run build && npm test && npm run typecheck && npm run test:e2e && npm run migrate && npm run perf
```

结果：`npm test` **61/61**，`npm run test:e2e` **11/11**，`typecheck` / `build` / `migrate` 通过，`npm run perf` 索引命中。

---

| # | 自查问题 | 结论 | 证据（测试文件 / 命令） |
|---|---|---|---|
| 1 | 用 A 的登录态请求 B 的资源 id，是否全部返回 404？ | **是**。`DELETE /auth/sessions/:id`、会话列表、批量校验均按 `req.user.id` 过滤；他人 id 返回 404，且不影响 B 的会话。业务实体路由同样强制服务端归属过滤。 | `tests/isolation.spec.ts`；`npx vitest run tests/isolation.spec.ts` |
| 2 | 密码在库中是否只有哈希？密钥是否全部来自环境变量？ | **是**。SQLite / Postgres 迁移只有 `password_hash`；argon2id 参数与 `SESSION_SECRET` 全部来自 env，生产强制替换密钥且 `PUBLIC_ORIGIN` 必须 https。 | `tests/security.spec.ts`（哈希与密钥断言）、`migrations/{sqlite,postgres}/0000_init.sql`、`src/config.ts`；`npx vitest run tests/security.spec.ts` |
| 3 | 断网时增删改是否可用？恢复网络后是否全部补写成功、有无重复记录？ | **是**。离线队列按顺序补写，`clientOpId` 幂等；实测断网增删改 → 联网后服务端与两个浏览器界面均无重复、无丢失，临时 ID 映射正确。 | `e2e/offline.spec.ts`；`npx vitest run --config vitest.e2e.config.ts e2e/offline.spec.ts` |
| 4 | 手机端删除一条记录，PC 端是否会真的消失、会不会刷新后「复活」？ | **不会复活**。软删除 `deleted_at` 参与 `/sync` 游标推送与 WS `change` 广播，客户端缓存同步剔除；刷新后仍为删除态。 | `tests/sync.spec.ts`（软删除参与增量同步）、`e2e/offline.spec.ts`（跨端删除后刷新）；`npx vitest run tests/sync.spec.ts` |
| 5 | 双端同时改同一条记录，是否有冲突提示、是否可能静默丢数据？ | **有提示、不静默丢弃**。不同字段自动字段级 LWW 合并；同一字段并发修改返回 409，前端 `ConflictCard` 让用户选服务器/本地版本。 | `tests/sync.spec.ts`（字段级合并 + 409 冲突解决）、`web/src/components/ConflictCard.vue`；`npx vitest run tests/sync.spec.ts` |
| 6 | WebSocket 是否鉴权？是否可能出现 A 收到 B 的变更广播？ | **握手鉴权，按 `user_id` 分房间**。未登录升级返回 401；A 的连接收不到 B 的广播。 | `tests/ws.spec.ts`；`npx vitest run tests/ws.spec.ts` |
| 7 | 换设备登录后主题、布局、自定义分类是否自动套用？ | **是**。主题与布局存 `preferences.data`，由 preference 实体经 `/sync` + WS 广播；另一设备自动应用。标签/分类为同步实体，跨端可见。 | `tests/sync.spec.ts`（偏好跨端同步）、`e2e/s5.spec.ts`（换会话刷新后主题保持）、`e2e/s5-remaining.spec.ts`（布局刷新保持）；`npm run test:e2e` |
| 8 | 未登录访问业务路由与业务 API 是否分别被拦？ | **分别拦截**。API 未登录返回 401（`requireAuth`）；页面未登录由 `/auth/me` 401 切到登录视图，e2e 用无 Cookie 访客上下文验证只出现登录页。 | `tests/auth.spec.ts`（业务接口 401）、`e2e/s6.spec.ts`（375px 访客上下文）；`npx vitest run tests/auth.spec.ts` |
| 9 | 是否存在拼接 SQL、未校验输入、未转义输出、可猜的公开附件 URL？ | **没有**。全部查询走 Drizzle 参数化；写接口 zod `.strict()` 拒绝未知字段（含 `user_id` / `isAdmin`）；Markdown 输出白名单渲染；本期无附件上传功能，故不存在公开附件 URL。统一错误响应带 `requestId`，安全响应头齐全。 | `tests/security.spec.ts`、`tests/isolation.spec.ts`、`web/src/services/markdown.ts`、`src/plugins/{validate,error,security}.ts`；`npx vitest run tests/security.spec.ts tests/isolation.spec.ts` |
| 10 | 375px 下是否横向滚动？底部按钮是否被安全区遮挡？ | **不横向滚动，底部有安全区留白**。真实 Edge 以 375×812 视口逐个打开今日/任务/记忆/复盘与登录页，`scrollWidth ≤ 375`；`body` 使用 `100dvh` 与 `env(safe-area-inset-bottom)`，实测 `padding-bottom > 0`。导航为顶部 Tab，无遮挡问题。 | `e2e/s6.spec.ts`；`npx vitest run --config vitest.e2e.config.ts e2e/s6.spec.ts` |
| 11 | 语音在不支持的浏览器是否无报错、无死按钮？是否存在「听到就直接写库」的路径？ | **无死按钮、无直接写库**。不支持 Web Speech 时 `VoiceButton` 整个不渲染；识别结果只进 `ConfirmCard` 草稿，点「存」才提交。e2e 用注入 Mock 与删除构造器两种方式验证。 | `e2e/s5-remaining.spec.ts`；`npx vitest run --config vitest.e2e.config.ts e2e/s5-remaining.spec.ts` |
| 12 | 列表 1000 条数据时是否流畅？接口是否有索引支撑？ | **流畅且命中索引**。`npm run perf` 在内存库插入 1000 条：`/sync?limit=100` 平均 12.03 ms / p95 55.19 ms，`/tasks` 全量平均 16.54 ms；`EXPLAIN QUERY PLAN` 输出 `SEARCH tasks USING INDEX tasks_sync_idx (user_id=?)`。前端首屏只挂载 50 个节点，e2e 实测 60 条首屏 50 + 加载更多补齐。 | `scripts/perf.ts`（`npm run perf`）、`e2e/s6.spec.ts`、`web/src/composables/useChunked.ts` |

---

## 本轮实测记录

```text
npm test              61 passed (12 files)
npm run test:e2e      11 passed (6 files)
npm run typecheck     pass
npm run build         pass（SW 版本 wb-static-b76be4aa8297）
npm run migrate       无新迁移
npm run perf          records=1000, sync100 avg=12.03ms p95=55.19ms,
                      listAll avg=16.54ms, usesIndex=true
```

## 实测中发现并修复的问题

1. **二维码 RS 交织条件写反**：把短块占位字节推入结果，导致自研二维码扫不出来。用独立解码器逐字节对比后修正为 `j >= numShortBlocks`；4 组链接/中文内容现已能被第三方解码器正确还原。
2. **Service Worker 版本号没注入**：Vite 的 `closeBundle` 发生在 public 目录复制之前，产物里仍是占位符；改为构建后脚本 `scripts/stamp-sw.mjs` 按产物哈希注入（并用 `replaceAll` 避免先替换注释里的占位符）。
3. **模板 ref 用普通变量声明**：`<script setup>` 中 `ref="canvas"` 绑不到 `let canvas`，二维码一律降级为复制链接；改为 `ref<HTMLCanvasElement | null>(null)`。
4. **`useChunked` 触发 TDZ**：`watch` 会立即求值数据源，但 `filtered` 定义在后面，导致记忆页运行时报 `Cannot access 'F' before initialization`；把 `chunk` 创建移到 `filtered` 之后。
5. **e2e 被全局限流误伤**：S6 用例多视图请求超过 100/min，`/tasks/view` 返回 429 被误判为错误态；测试环境把 `GLOBAL_PER_MIN` 提到 10000（生产默认值不变）。

## 阶段 1 增补（2026-11-30）

上线体检、部署自动化、局域网模式与备份闭环已交付，基线从 61 单测 / 11 e2e 提升到 **76 单测 / 12 e2e**，typecheck / build / 四道门禁全绿。新增测试：`tests/{doctor,lan-cookie,health}.spec.ts`、`e2e/lan.spec.ts`。体检 WARN/FAIL 分层、部署失败门禁演示、pm2 实跑探活、备份恢复演练与 LAN 跨端实测证据见 [`stage1-delivery.md`](stage1-delivery.md)。

## 阶段 2 增补（2026-11-30）

PWA 安装闭环与一次性配对 token 已交付，基线从 76 单测 / 12 e2e 提升到 **80 单测 / 16 e2e**，typecheck / build 全绿。新增测试 `tests/{pair}.spec.ts`、`e2e/pwa-pair.spec.ts`。安装引导按 Android/桌面原生与 iOS 图文分支、standalone 隐藏、7 天免打扰；`sw.js` 导航离线回退注入离线标记且 API/WS 不缓存；配对 token 只存哈希、10 分钟一次性、绑定签发用户、只标记关系不改数据归属。证据与手动事项见 [`stage2-delivery.md`](stage2-delivery.md)。

## 阶段 3 增补（2026-11-30）

工作台名称自定义与同步缺口补齐已交付，基线从 80 单测 / 16 e2e 提升到 **86 单测 / 20 e2e**，typecheck / build 全绿。新增测试 `tests/workspace.spec.ts`（6）、`e2e/workspace-sync.spec.ts`（4）。名称复用 `preferences.data.workspace` 走既有同步协议，A 改名后 B 不刷新可见；动态 manifest 按登录用户返回工作台名；名称 zod strict + 文件名清洗 + 全局无写死旧名；同步补齐切后台先补齐再重连、断线可见状态、会话台数、冲突内容摘要、离线队列明细。端到端可见性证据见 [`sync-verification.md`](sync-verification.md)，交付清单见 [`stage3-delivery.md`](stage3-delivery.md)。

## 边界说明

- 二维码内容是 `window.location.origin + '/'`，由前端零依赖算法在本地画到 canvas；生成异常时只显示可复制链接，不请求任何短链/二维码服务。
- PWA Service Worker 只缓存静态资源；API、WS 与 SW 自身永不缓存；版本按产物哈希注入，旧缓存自动清理，「检查更新」按钮可触发强制刷新。`file://` 下不注册 SW。
- 本期没有附件上传功能，因此自查 9 的「公开附件 URL」一项为「功能不存在，不适用」。
- 1000 条压测在本地内存库执行，数字代表本机量级；前端分片为「加载更多」式窗口，不是虚拟滚动。
