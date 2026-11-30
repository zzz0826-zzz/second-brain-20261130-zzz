#!/usr/bin/env bash
# 一条命令上线：体检 -> 拉取/构建 -> 迁移 -> 前端构建 -> 起服务 -> 探活。
# 任一步失败立即停止（set -e + ERR trap），并打印回滚方式。
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${DEPLOY_MODE:-docker}"
echo "== 部署路径：${MODE} =="

rollback() {
  echo ""
  echo "❌ 部署失败：上一条命令退出码 $1（行 $2）"
  echo "回滚方式："
  if [ "$MODE" = "pm2" ]; then
    echo "  npx pm2 stop second-brain"
    echo "  npm run restore -- backups/<故障前备份文件>   # 如需回滚数据"
    echo "  npx pm2 start ecosystem.config.cjs"
  else
    echo "  docker compose down"
    echo "  npm run restore -- backups/<故障前备份文件>   # 如需回滚数据"
    echo "  docker compose up -d"
  fi
  echo "排查：查看上方失败步骤与日志（docker compose logs app / npx pm2 logs second-brain）。"
}
trap 'rollback $? $LINENO' ERR

echo "== 1/7 上线体检（部署强校验） =="
npx tsx scripts/doctor.ts --deploy

if [ -d .git ]; then
  echo "== 2/7 拉取最新代码 =="
  git pull --ff-only
else
  echo "== 2/7 当前目录不是 git 仓库，跳过拉取（仅构建本地代码） =="
fi

echo "== 3/7 安装依赖 =="
if [ -f package-lock.json ]; then npm ci; else npm install; fi

echo "== 4/7 数据库迁移（两条路径共用） =="
npm run migrate

echo "== 5/7 构建前端并注入 SW 版本（两条路径共用） =="
npm run build

echo "== 6/7 启动服务 =="
mkdir -p logs
if [ "$MODE" = "pm2" ]; then
  npx pm2 reload ecosystem.config.cjs || npx pm2 start ecosystem.config.cjs
else
  docker compose up --build -d
fi

echo "== 7/7 部署后探活（含公网可达与证书） =="
npx tsx scripts/probe.ts

echo ""
echo "✅ 部署完成：${PUBLIC_ORIGIN:-http://localhost:3000}"
echo "下一步：按 docs/launch-checklist.md 逐项确认（注册、注销、导出、手机安装、备份定时）。"
