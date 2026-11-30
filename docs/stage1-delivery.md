# 阶段 1 交付实证：上线体检 / 一条命令部署 / 局域网模式 / 备份闭环

执行日期：2026-11-30。所有命令在项目根目录执行。

## 1. 四道门禁真实输出

```text
$ npm run typecheck
tsc -p tsconfig.json --noEmit && vue-tsc --noEmit -p web/tsconfig.json
（无输出，退出码 0）

$ npm run build
✓ 80 modules transformed.
dist/index.html  0.79 kB
dist/assets/index-e7v2WdVk.css 34.32 kB
dist/assets/index-B65PL26Y.js 171.04 kB
Service Worker 版本: wb-static-70795febb542
（退出码 0）

$ npm test
Test Files  15 passed (15)
Tests       76 passed (76)      # 原基线 61，新增 15
Duration    13.03s

$ npm run test:e2e
Test Files  7 passed (7)
Tests       12 passed (12)      # 原基线 11，新增 e2e/lan.spec.ts
Duration    21.38s
```

新增测试文件：`tests/doctor.spec.ts`（9）、`tests/lan-cookie.spec.ts`（4）、`tests/health.spec.ts`（2）、`e2e/lan.spec.ts`（1）。
为消除测试环境自身的多轮轮询触发生产级限流，`e2e/offline|s3|s4|s5|s5-remaining.spec.ts` 显式设置 `GLOBAL_PER_MIN=10000`，**生产默认 100 不变**。

## 2. doctor 能真实捕获的失败

本地体检：`npm run doctor` → 通过 7 / 警告 7 / 失败 0。WARN 项明确标注「不算通过」。

```text
⚠️  PUBLIC_ORIGIN 配置：本地/试用环境使用 http（http://localhost:3123）
⚠️  FORCE_HTTPS / TRUST_PROXY 组合：本地 http 开发组合
⚠️  manifest 与 PUBLIC_ORIGIN 同域：配置同域；部署前无法实测可达性
⚠️  应用端口 3123 未被占用：端口已有进程监听，部署启动会失败
⚠️  80/443 可达：本地模式无法判定公网入站
⚠️  邀请码策略：INVITE_ONLY=false，任何人可注册
⚠️  公网 HTTPS 与证书：本地模式未实测公网证书
```

部署强校验通过路径（示例域名）：`PORT=3000 TRUST_PROXY=true PUBLIC_ORIGIN=https://example.com DOMAIN=example.com npx tsx scripts/doctor.ts --deploy` → 通过 12 / 警告 2 / 失败 0；80/443 实测可达，证书校验通过。

失败路径演示：`SESSION_SECRET=replace-me-... PUBLIC_ORIGIN=https://example.com DOMAIN=example.com DEPLOY_MODE=docker npm run deploy` 在**第 1/7 步**停止：

```text
❌ SESSION_SECRET 已设置：仍是占位值
❌ FORCE_HTTPS / TRUST_PROXY 组合：FORCE_HTTPS=false，TRUST_PROXY=false
❌ 应用端口 3123 未被占用：端口已有进程监听
汇总：通过 9，警告 1，失败 4
门禁结论：存在失败项，部署已停止。
❌ 部署失败：上一条命令退出码 1（行 28）
回滚方式：
  docker compose down
  npm run restore -- backups/<故障前备份文件>
  docker compose up -d
（退出码 1）
```

「迁移未应用」「dist 未构建」「PUBLIC_ORIGIN localhost」由 `tests/doctor.spec.ts` 逐项断言为 FAIL，不会误报成功。

## 3. pm2 路径实跑

当前 Windows Git Bash 会话结束后 pm2 守护进程会被回收，因此用 pm2 自带的前台模式实测同一份 `ecosystem.config.cjs`：

```text
$ PORT=3000 PUBLIC_ORIGIN=https://localhost:3000 ./node_modules/.bin/pm2-runtime ecosystem.config.cjs
$ npm run probe -- --local
✅ /healthz 含 DB 与版本：HTTP 200，status=ok，db=ok，version=0.1.0
✅ 首页 200：HTTP 200
✅ manifest 200：HTTP 200
✅ 静态资源 200：HTTP 200
✅ WS 握手可达：HTTP 401（未带 Cookie，鉴权生效且路由存在）
探活结论：全部通过。
```

Docker 路径：`docker compose config --quiet` 校验通过；本机 Docker 守护进程未运行（`docker info` 不可用），因此镜像构建与 Caddy 证书签发无法在此环境完成，需在服务器上执行 `DEPLOY_MODE=docker npm run deploy`。两条路径共用 `npm run migrate`、`npm run build`、`npm run backup`、`npm run probe`，无分叉。

## 4. 备份 → 恢复 → 数据一致演练

```text
$ npm run backup:drill
恢复前已备份当前库: backups/pre-restore-*.db
SQLite 恢复完成: data/drill.db
✅ 备份恢复演练通过：2 条任务 + 1 条笔记逐字段一致
备份文件：backups/sqlite-2026-11-30T07-47-24-355Z.db
```

演练使用独立 `data/drill.db`，不触碰线上数据；`backup.ts` 已按 `BACKUP_KEEP` 轮转清理旧备份。定时文件：`deploy/wb-backup.timer` / `deploy/crontab.example`，日志轮转 `deploy/logrotate.conf`。

## 5. 局域网模式实测

- `PORT=3010 npm run lan` 打印内网地址、终端二维码，并生成 `backups/lan-qr-192-168-226-1.png`（已目视确认为可扫描二维码）。
- 终端提示：非加密连接、不要公共 WiFi、PWA/语音/通知不可用、当前注册策略。
- Edge 实测页面：`getByTestId('lan-banner')` 可见，文案包含「局域网试用模式 · 非加密连接」「公共 WiFi」「PWA 安装」；普通模式下不显示（`e2e/lan.spec.ts`）。
- 真实注册：成功进入首页，Cookie 为 `wb_session secure=false domain=192.168.226.1`。
- 跨端同步：同一账号两个浏览器上下文，一端新增任务，另一端 **270ms** 内可见，无需刷新。
- 安全护栏由 `tests/lan-cookie.spec.ts` 证明：LAN 模式下公网 TCP 对端仍下发 `Secure`；伪造 `X-Forwarded-For` / `X-Real-IP` 不改变判定；非 LAN 模式私网对端也保持 `Secure`；`HttpOnly`、`SameSite=Strict` 始终不变。

## 6. 需要你手动完成的事项

1. 准备公网服务器（安全组放行 80/443/22）与域名 A 记录；境内服务器须完成 ICP 备案。
2. 在服务器 `.env` 写入正式 `DOMAIN`、`PUBLIC_ORIGIN=https://你的域名`、新 `SESSION_SECRET`、灰度期 `INVITE_ONLY=true` 与邀请码。
3. 服务器上执行 `npm run doctor -- --deploy`，确认无 ❌；再执行 `DEPLOY_MODE=docker npm run deploy`。
4. 证书签发后按 `docs/launch-checklist.md` 真实走通注册、注销、导出、手机安装 PWA。
5. 启用定时备份（`systemctl enable --now wb-backup.timer` 或安装 crontab）与日志轮转；配置 `pm2 startup`（若走备用路径）。
6. 把异地备份目标接入你的对象存储或另一台机器，避免备份与数据库同盘。
