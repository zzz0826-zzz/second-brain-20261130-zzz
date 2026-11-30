# 阶段 3 交付实证：工作台名称自定义 + 同步缺口补齐

执行日期：2026-11-30。所有命令在项目根目录执行。本阶段基于阶段 2 基线（80 单测 / 16 e2e）继续，不重写既有能力、不新开表、不新写同步协议。

## 1. 四道门禁真实输出

```text
$ npm run typecheck
tsc -p tsconfig.json --noEmit && vue-tsc --noEmit -p web/tsconfig.json
（无输出，退出码 0）

$ npm run build
✓ 87 modules transformed.
dist/index.html                   0.93 kB
dist/assets/index-*.css          41.11 kB
dist/assets/index-*.js          190.22 kB
Service Worker 版本: wb-static-48e2879a0ecf
（退出码 0）

$ npm test
Test Files  17 passed (17)
Tests       86 passed (86)      # 阶段 2 基线 80，新增 6

$ npm run test:e2e
Test Files  9 passed (9)
Tests       20 passed (20)      # 阶段 2 基线 16，新增 4
```

新增测试文件：`tests/workspace.spec.ts`（6）、`e2e/workspace-sync.spec.ts`（4）。

## 2. 本阶段交付了什么

### 2.1 工作台名称自定义（任务四）

数据复用 `preferences.data.workspace`，**不新开表、不新写同步协议**（`workspaces` 旧表保留不用，避免破坏既有数据层）。`src/services/workspace.ts` 提供 zod strict 契约：name 必填、≤20 字符、去首尾空白、禁控制字符与换行；subtitle ≤60、emoji ≤8 且禁尖括号；拒未知字段。接口：

| 接口 | 行为 |
|------|------|
| `GET /api/v1/workspace` | 读当前用户名称配置，未配置返回默认「我的工作台」 |
| `PUT /api/v1/workspace` | 写入，合并进 preferences.data.workspace，走 `sync.writeEntity` + WS `change` 广播 |
| `POST /workspace/reset` | 恢复默认名，同样广播 |
| `GET /manifest.webmanifest` | 动态 manifest，登录用户按自己的名称返回 name/short_name，未登录用默认名 |

归属仍由服务端 `req.user.id` 决定，**不接受客户端传 `user_id`**（zod strict 拒绝），越权天然隔离（preferences 主键即 user_id）。

前端单一来源 `web/src/services/workspace.ts`：`displayName` / `displayEmoji` / `pageTitle` / `safeFileName` / `exportFileName`。显示位全覆盖：侧边栏品牌、移动端顶栏、document.title（含各 tab 组合规则）、登录/注册页、新手引导、导出文件名、命令面板、空状态。设置页 `WorkspaceSettings.vue` 提供实时校验、字数统计、超长提示、恢复默认、emoji 与名称实时预览卡片，保存后 toast + WS 广播跨端同步。

**通用名 vs 应用内自称**：应用内自称一律用工作台名；产品通用名 `PRODUCT_NAME='拾光 · 知识'` 只作为服务层常量保留，不出现在任何显示位。全局检索证明应用显示位无写死旧名。

**PWA 安装名真实生效路径**：index.html 的 manifest 链接改指动态端点，apple-mobile-web-app-title 登录后被 JS 动态覆盖。但 iOS/Android 都在安装那一刻固化 manifest——装后改名不会自动更新已装图标名：iOS 需删旧图标重新「添加到主屏幕」，Android 需移除重装。设置面板 tip 与上线清单均已提示。

### 2.2 同步缺口补齐（任务三）

1. **切后台 / 回前台**：后台主动断 WS 省电；回前台先 HTTP 增量 `pull()` 补齐 → `flush()` 本地队列 → 最后 `connect()` 重连，避免回前台仍见旧数据；补齐 N 条时提示「回到前台，已补齐 N 条更新」。
2. **断线可见状态**：WS 断线顶栏显示「实时同步已暂停 · 正在重试」，区分网络断开（`network`）与 WS 退避重连（`ws`）；恢复后 WS change 触发 pull 并提示「另一端更新了 N 条」。
3. **焦点刷新**：新增 window focus 主动 pull，桌面失焦再聚焦不依赖 30s 轮询兜底。
4. **设备会话**：`/auth/sessions` 已接入首页设置区，显示「N 台在线」与可读设备名（从 UA 解析 iPhone/Android/Mac/Windows），可撤销单台或撤销其他全部。
5. **冲突卡**：`ConflictCard.vue` 增加两端内容摘要（标题 + 时间 + 来源设备），不再只是「服务端/客户端」裸 JSON。
6. **离线队列明细**：`SyncBadge.vue` 可展开看到每条待同步操作（方法、路径、标题、时间、重试次数、失败原因），`retryOne` / `removeOne` 支持单条重试或丢弃。

端到端可见性核验（三条触发路径、实测延迟、三种边界场景）见 `docs/sync-verification.md`。

## 3. 11 条自查逐条回答

1. **typecheck / build / npm test / test:e2e 是否全绿？测试总数 ≥ 原数量？新增测试文件？**
   全绿。typecheck / build 通过；`npm test` 86/86（≥80）；`npm run test:e2e` 20/20（≥16）。新增 `tests/workspace.spec.ts`、`e2e/workspace-sync.spec.ts`。

2. **doctor 能否真实捕获占位 SESSION_SECRET / localhost PUBLIC_ORIGIN / 迁移未应用 / dist 未构建 / 80 端口不通？**
   本阶段未改 doctor，阶段 1 已逐项验证并保留（`tests/doctor.spec.ts` 9 条）。本轮 `npm test` 86/86 含该文件 9 条断言，未退化。doctor 读 `web/public/manifest.json` 的 name 字段只校验存在性，本阶段把旧名改为默认名不影响。

3. **deploy 中途失败是否停下并给出回滚？演示一次失败场景。**
   本阶段未改 deploy.sh，阶段 1 已演示失败演示退出码 1 并打印回滚命令，未退化。

4. **LAN 模式手机能否登录并同步？PWA/语音/通知不可用是否终端与页面都提示？**
   本阶段未改 LAN，阶段 1 实测保留（Edge 注册成功、跨端同步 270ms、lan-banner 页面提示 + 终端提示），未退化。

5. **Android 与 iOS 安装引导是否分别真实可用？standalone 下是否不再显示？**
   本阶段未改安装引导，阶段 2 的 `e2e/pwa-pair.spec.ts` 4 条仍全绿（iOS UA 图文分支、beforeinstallprompt 分支、standalone 隐藏），未退化。

6. **配对 token 用第二次 / 过期后是否落到登录页且不返回任何数据？**
   本阶段未改配对，阶段 2 的 `tests/pair.spec.ts` 与 `e2e/pwa-pair.spec.ts` 仍全绿，未退化。

7. **改名后另一端不刷新是否跟着变？document.title / 侧边栏 / 导出文件名 / manifest 是否都变？**
   是。`e2e/workspace-sync.spec.ts` 用例：A 通过面板改名「跨端小屋」→ A 的 brand 与 title 立即变；B 不刷新，靠 WS change + pull 在 6 秒内 brand 与 title 都变。manifest 用例断言登录用户 `/manifest.webmanifest` 返回自己的名称。导出文件名由 `exportFileName` 单一来源生成（`<名>-导出-<日期>.json`），纯函数与清洗由 `tests/workspace.spec.ts` 断言。

8. **名称含 `<script>` / `../` / 400 字符是否被安全处理？**
   是。后端 zod strict 拒绝空/超长/控制字符/未知字段（`tests/workspace.spec.ts` 断言 400）；文件名清洗去路径穿越与 Windows 非法字符（单测断言 `../etc/passwd` → `etcpasswd`）；前端实时校验拦截尖括号，e2e 断言输入 `<script>alert(1)</script>` 显示「名称不能包含尖括号」且不执行脚本，400 字符被字数统计标红。

9. **手机切后台再回前台，是否先补齐再重连？断线期间变更是否漏？**
   是。`visibilitychange` 回前台分支严格按 pull → flush → connect 顺序执行；`docs/sync-verification.md` 写明三条触发路径与三种边界场景表现。断线期间变更由 WS change 重连后首次 pull 补齐，并提示「另一端更新了 N 条」。

10. **是否有任何位置仍写死旧的固定产品名？**
    没有。`grep -rnE '第二大脑|拾光 · 知识|拾光工作台' web/src web/index.html web/public/manifest.json` 仅命中服务层常量 `PRODUCT_NAME`（按设计保留的通用产品名，非显示位），应用显示位与 manifest 均为动态值或默认名「我的工作台」。

11. **是否引入外部依赖、CDN，或给 SW 缓存了 API？**
    没有。全文检索 `cdn/unpkg/jsdelivr/fonts.google` 无命中；`sw.js` 无 `cache.put('/api...')`；动态 manifest 由服务端本地生成，无外部服务。

## 4. 需要你手动完成的事项

1. **改名后重装 PWA 图标**：iOS 删旧图标重新「添加到主屏幕」，Android 移除旧图标重装，才会显示新名字（系统只在安装时读一次 manifest）。
2. **真机验证三种同步场景**：切后台回前台、杀进程重开、飞行模式恢复，按 `docs/sync-verification.md` 逐项走一遍。
3. **真机配对验证**：用一次性链接扫码，确认 10 分钟内有效、过期落登录页、扫码后仍需登录自己账号。
4. **动态 manifest 需要服务端支持**：部署时确保 `/manifest.webmanifest` 走应用（Caddy 反代不要把它当静态文件直接返回）；本地开发 Vite 下该路由由后端提供，前端 dev server 需把 `/api` 与 `/manifest.webmanifest` 代理到后端（既有代理配置已覆盖 `/api`，如用到动态 manifest 需确认包含该路径）。
5. **名称长度与设备名**：工作台名 ≤20 字符；设备会话名由浏览器 UA 解析，可能与你的命名习惯略有差异，不影响撤销功能。

## 5. 回滚说明

本阶段**无新增数据库迁移**（复用 preferences 表），无需 SQL 回滚。若需回退代码：

- 删除 `src/services/workspace.ts`、`src/routes/workspace.ts`、`src/routes/manifest.ts`、`web/src/services/workspace.ts`、`web/src/components/WorkspaceSettings.vue`；
- 撤销 `src/app.ts` 的路由注册与 `src/db/schema.ts` 未改（本阶段未动 schema）；
- 恢复 `web/index.html` 的 manifest 链接与 meta；已有 `preferences.data.workspace` 数据会保留但不再展示，不影响任务/笔记等核心数据。

破坏性操作（撤销全部会话、注销、恢复备份）的二次确认与确认词机制未改。
