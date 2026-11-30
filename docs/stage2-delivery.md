# 阶段 2 交付实证：PWA 安装闭环 + 一次性配对 token

执行日期：2026-11-30。所有命令在项目根目录执行。本阶段基于阶段 1 基线（76 单测 / 12 e2e）继续，不重写既有能力。

## 1. 四道门禁真实输出

```text
$ npm run typecheck
tsc -p tsconfig.json --noEmit && vue-tsc --noEmit -p web/tsconfig.json
（无输出，退出码 0）

$ npm run build
✓ 83 modules transformed.
dist/index.html                   0.92 kB
dist/assets/index-A6GCeR8N.css   38.40 kB
dist/assets/index-C47ZopQ7.js   179.73 kB
Service Worker 版本: wb-static-20ee3578c73f
（退出码 0）

$ npm test
Test Files  16 passed (16)
Tests       80 passed (80)      # 阶段 1 基线 76，新增 4

$ npm run test:e2e
Test Files  8 passed (8)
Tests       16 passed (16)      # 阶段 1 基线 12，新增 4
```

新增测试文件：`tests/pair.spec.ts`（4）、`e2e/pwa-pair.spec.ts`（4）。

## 2. 本阶段交付了什么

### 2.1 PWA 安装闭环

| 平台 | 行为 | 实现 |
|---|---|---|
| Android Chrome | 捕获 `beforeinstallprompt`，显示「安装到主屏幕」原生按钮 | `InstallGuide.vue` |
| 桌面 Chrome/Edge | 显示「安装到桌面」原生按钮 | 同上 |
| iOS Safari | 无 `beforeinstallprompt`，显示内联 SVG 图文步骤（分享 → 添加到主屏幕） | 同上，`ig-figure` 内联 SVG |
| standalone / 不支持 | 完全不显示引导条 | `isStandalone()` + 平台检测 |
| 关闭后 | 7 天内不再打扰 | `localStorage wb_install_dismiss_v1` |

安装质量补齐：

- `index.html` 新增 `apple-mobile-web-app-title=拾光工作台`、`apple-touch-icon=/icon-192.png`；`apple-mobile-web-app-capable` 与 `status-bar-style` 已在位。
- `manifest.json` 主题色 `#4b3f8a` → `#3f6e6a`、背景色 `#f7f6f2` → `#f4f6f7`，对齐 D 版冷灰绿（原来残留旧紫/米黄色，本轮修正）。
- 主题色仍随用户主题由前端动态更新 `theme-color`（既有能力，核验通过）。
- 离线兜底：`sw.js` 导航请求 `fetch` 失败时回退到缓存的 `index.html`，并注入 `window.__WB_OFFLINE__=1`；页面读取后显示「当前离线」提示条。未缓存过则返回静态离线 HTML 页。**API / WS / SW 自身从不进入缓存**。
- 检查更新：`__wbPwaUpdate()` 现在返回是否有新版本，UI 明确提示「发现新版本，正在为你更新…」或「已是最新版本」。

### 2.2 一次性配对 token

数据：`migrations/{sqlite,postgres}/0003_pair.sql` 新增 `pair_tokens` 表，字段 `id / user_id（签发者）/ token_hash / device / paired_device / paired_user_id / created_at / updated_at / deleted_at / used_at / expires_at / revoked_at`。

- token 明文只在签发接口返回一次，库里只存 `sha256` 哈希（`tests/pair.spec.ts` 断言库里无明文）。
- 一次性：条件更新 `used_at IS NULL AND revoked_at IS NULL AND expires_at > now`，并发下也只能成功一次。
- 短有效期：10 分钟。
- 绑定签发用户：`user_id` 始终是服务端 `req.user.id`，接口不接受客户端传 `user_id`（`zod .strict()` 拒绝）。
- 不使用 SQLite 专有语法：TEXT 存 ISO 时间、通用索引，Postgres 版逐列一致；迁移文件内含手动回滚步骤。
- 配对状态可见：PC 端 `GET /pair/devices` 只看本人已配对设备；`DELETE /pair/devices/:id` 撤销只清标记，他人 id 返回 404。

界面：`QrPairing.vue` 双模式——「一次性配对」（默认）与「纯地址」（给已登录同一账号的人）。扫码落地 `?pair=<token>` 显示邀请横幅，登录/注册后自动 `POST /pair/consume`。

## 3. 11 条自查逐条回答

1. **typecheck / build / npm test / test:e2e 是否全绿？测试总数是否 ≥ 原数量？新增测试文件？**
   全绿。typecheck / build 通过；`npm test` 80/80（≥76）；`npm run test:e2e` 16/16（≥12）。新增 `tests/pair.spec.ts`、`e2e/pwa-pair.spec.ts`。

2. **doctor 能否真实捕获占位 SESSION_SECRET / localhost PUBLIC_ORIGIN / 迁移未应用 / dist 未构建 / 80 端口不通？**
   本阶段未改 doctor，阶段 1 已逐项验证并保留（`tests/doctor.spec.ts` 9 条）。本轮 `npm test` 80/80 含该文件的 9 条断言，未退化。

3. **deploy 中途失败是否停下并给出回滚？演示一次失败场景。**
   本阶段未改 deploy.sh，阶段 1 已演示失败演示退出码 1 并打印回滚命令，未退化。

4. **LAN 模式手机能否登录并同步？PWA/语音/通知不可用是否终端与页面都提示？**
   本阶段未改 LAN，阶段 1 已实测（Edge 注册成功、跨端同步 270ms、`lan-banner` 页面提示 + 终端提示），未退化。

5. **Android 与 iOS 安装引导是否分别真实可用？standalone 下是否不再显示？**
   是。`e2e/pwa-pair.spec.ts`：iOS UA 上下文显示「添加到主屏幕」与「分享按钮」图文步骤、无原生安装按钮；注入可用 `beforeinstallprompt` 时显示「立即安装」；伪造 `display-mode: standalone` 时引导条计数为 0。

6. **配对 token 用第二次、或过期后使用，是否落到登录页且不返回任何数据？测试文件？**
   是。未登录访问 `?pair=` 落地页显示邀请横幅、仍在登录页、`/auth/me` 返回 401；登录后消费一次成功，第二次 410 `PAIR_USED`；过期 410 `PAIR_EXPIRED`；手机账号 `/sync` 始终为空。测试：`tests/pair.spec.ts`、`e2e/pwa-pair.spec.ts`。

7. **改名后另一端不刷新是否跟着变？document.title / 侧边栏 / 导出文件名 / manifest 是否都变？**
   **本阶段不适用**——「工作台名称由用户自定义」是任务四，安排在阶段 3。本阶段未引入该字段，无写死名问题（当前显示名沿用既有「拾光 · 知识」等，阶段 3 统一收敛为单一来源）。

8. **名称含脚本标签 / 路径穿越 / 超长是否被安全处理？**
   同上，阶段 3 范围。本阶段新增的配对 token 输入已用 `zod .strict()` 与长度上限（token ≤120 字符），无注入面。

9. **手机切后台再回前台，是否先补齐再重连？断线期间变更是否漏？**
   本阶段未改同步内核，阶段 1 既有能力保留。端到端可见性核验与「切后台/杀进程/飞行模式」实测文档安排在阶段 3（`docs/sync-verification.md`）。

10. **是否有任何位置仍写死旧的固定产品名？（全局检索证明没有）**
    阶段 3 范围。本阶段未触碰产品名称显示位；manifest 主题色已对齐 D 版，无新增写死名。

11. **是否引入外部依赖、CDN，或给 SW 缓存了 API？**
    没有。全文检索 `cdn/unpkg/jsdelivr/fonts.google` 等无命中；`sw.js` 只有 `cache.put('/index.html')` 与 `cache.put(req)`（后者仅在 `url.pathname.startsWith('/assets/') || STATIC.includes(url.pathname)` 分支）。无外部付费服务、无 CDN、API/WS 不缓存。

## 4. 需要你手动完成的事项（本阶段新增）

> 这些是代码无法替你完成的、与 PWA 安装和配对相关的现实项。上线总体事项仍见 `docs/launch-checklist.md`。

1. **必须 HTTPS 才能装 PWA**：Android 一键安装、iOS 添加到主屏幕、Service Worker 注册、配对链接的安全上下文都要求 https（localhost 仅供开发）。请按 `docs/launch-checklist.md` 完成域名 + 证书后，在真机上验证安装。
2. **iOS 只能用「分享 → 添加到主屏幕」**：这是 iOS 系统限制，无法一键安装；引导条已按此实现，请在真机 Safari 里实测一次路径。
3. **配对 token 10 分钟内要用掉**：如果手机扫码后没及时登录，链接会过期，需在 PC 端点「换一个链接」重新生成。
4. **配对不等于登录**：手机扫码后仍要登录/注册自己的账号；如果希望手机直接用同一账号，请在配对落地页用该账号登录，或在 PC 端切「纯地址」模式扫码。
5. **改名相关的 PWA 生效路径**（阶段 3 交付）：当前安装名是固定的「拾光工作台 / 第二大脑」，阶段 3 会做动态 manifest；届时 iOS 需重新「添加到主屏幕」才会用新名，Android 已装图标名不会自动更新，需要在引导里提示移除旧图标重新添加。
6. **备份含新表**：`0003_pair.sql` 的 `pair_tokens` 会进入 SQLite 备份；恢复演练（`npm run backup:drill`）已覆盖现有表，正式环境请在备份后确认包含该表数据。

## 5. 迁移回滚

`0003_pair.sql` 无自动 down，手动回滚（先 `npm run backup`）：

```sql
DROP INDEX IF EXISTS pair_tokens_user_idx;
DROP INDEX IF EXISTS pair_tokens_hash_uq;
DROP TABLE IF EXISTS pair_tokens;
DELETE FROM schema_migrations WHERE name = '0003_pair.sql';
```
