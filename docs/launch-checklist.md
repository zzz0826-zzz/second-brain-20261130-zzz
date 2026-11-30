# 上线检查清单（阶段 1）

> 用法：按顺序逐项打勾；任何一项未确认，不要对外宣布上线。

## A. 需要你亲自准备的东西（代码无法代替）

- [ ] 一台有公网 IP 的服务器，安全组放行 80/443/22；系统建议 Ubuntu 22.04+，Node 20+。
- [ ] 一个域名，并把 A/AAAA 记录解析到该服务器公网 IP；DNS 生效后再部署。
- [ ] **境内服务器绑定域名必须完成 ICP 备案**，否则 80/443 会被拦截。
- [ ] Caddy 自动申请证书需要 80 端口能从公网入站；80 不通时 ACME HTTP-01 必然失败。
- [ ] 准备一个异地备份存放位置（对象存储/另一台机器），避免备份与数据库同盘。
- [ ] 生成并保存 `SESSION_SECRET`（`openssl rand -hex 32`），不要提交到仓库。
- [ ] 确定邀请码策略：灰度期建议 `INVITE_ONLY=true` + `INVITE_CODES`。
- [ ] 手机一台，用于真实走通注册、同步与 PWA 安装。

## B. 部署前门禁

- [ ] 在服务器上执行 `npm run doctor -- --deploy`，结果无 ❌。
- [ ] 确认 WARN 已逐条阅读：WARN 表示「不适用或需人工确认」，**不是通过**。
- [ ] 确认 `FORCE_HTTPS=false` + `TRUST_PROXY=true`（Caddy 终止 TLS）或 `true/false`（应用直出）。
- [ ] 确认数据库迁移完整：`npm run migrate` 输出「无新迁移」。
- [ ] 确认 `web/dist/sw.js` 已注入 BUILD_ID（不存在 `__BUILD_ID__`）。

## C. 部署与探活

- [ ] Docker 路径：`DEPLOY_MODE=docker npm run deploy`；或裸机 pm2 路径：`DEPLOY_MODE=pm2 npm run deploy`。
- [ ] 两条路径共用 `npm run migrate`、`npm run build`、`npm run backup`、`npm run probe`。
- [ ] 部署后 `npm run probe` 全绿：`/healthz`（含 DB 与版本）、首页 200、manifest 200、静态资源 200、WS 握手可达。
- [ ] **公网 HTTPS 探活通过且证书有效**：这是上线成功的最终判据，本地 doctor 结果不能代替。
- [ ] pm2 路径额外确认 `npx pm2 status` 为 online，且 `pm2 startup` 已配置开机自启。

## D. 上线后真实业务验证

- [ ] 用邀请码真实注册一个新账号，确认收到 Session Cookie 且刷新后保持登录。
- [ ] 新增一条任务与一条笔记，手机端不刷新可见；反向再验证一次。
- [ ] 真实走通注销流程（输入确认词 `DELETE`），确认会话失效。
- [ ] 真实导出一次 JSON，文件名合法、内容不含他人数据。
- [ ] 在手机上真实安装一次 PWA（Android 用安装按钮，iOS 用分享 → 添加到主屏幕），并从主屏图标打开。
- [ ] 确认局域网试用提示只在 LAN 模式出现，正式域名下不出现。

## E. 运维闭环

- [ ] 备份已定时：systemd `wb-backup.timer` 已 enable --now，或 cron 已安装 `deploy/crontab.example`。
- [ ] `BACKUP_KEEP` 已设置（建议 14），`backups/` 中旧备份会被自动清理。
- [ ] 已完成一次真实演练：`npm run backup:drill` 输出「备份恢复演练通过」。
- [ ] 日志轮转已安装：`deploy/logrotate.conf` 放到 `/etc/logrotate.d/second-brain`。
- [ ] 健康检查与自动重启已启用：compose `restart: unless-stopped` 或 pm2 `autorestart: true`。

## F. 失败与回滚

- [ ] 知道部署失败时脚本会停下并打印回滚命令；不要手动跳过门禁继续。
- [ ] 数据回滚：`npm run restore -- backups/<文件>`，恢复前会自动备份当前库。
- [ ] 出现证书失败先看 80 端口和 DNS，再看 `docker compose logs caddy`。

## G. 阶段 2/3 追加确认

- [ ] 正式 HTTPS 下手机真实装过一次 PWA（Android 安装按钮 / iOS 分享 → 添加到主屏幕），从主屏图标全屏打开。
- [ ] 用一次性配对链接扫码，验证 10 分钟内有效、过期落登录页、扫码后仍需登录自己账号。
- [ ] 在设置页把工作台名称改成自己的名字，确认另一端不刷新自动变；导出 JSON 文件名含新名。
- [ ] 改名后重装 PWA 图标（iOS 删旧图标重新添加、Android 移除重装），确认主屏显示新名。
- [ ] 手机切后台再回前台、杀进程重开、飞行模式恢复各验证一次同步补齐，确认无丢失无重复。
- [ ] 断网时查看状态条「实时同步已暂停」，展开队列明细看到待同步条目，联网后全部补齐。

阶段 1 实测记录见 `docs/stage1-delivery.md`；阶段 2 见 `docs/stage2-delivery.md`；阶段 3 见 `docs/stage3-delivery.md`；同步核验见 `docs/sync-verification.md`。
