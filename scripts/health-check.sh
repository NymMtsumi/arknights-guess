#!/usr/bin/env bash
# 手动检查与现有分钟心跳共用业务和存储检查。
set -euo pipefail
cd "$(dirname "$0")/.."
pm2 jlist | node -e '
  const processes = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const app = processes.find(p => p.name === "liyiba")?.pm2_env;
  if (app?.status !== "online" || app.unstable_restarts !== 0) process.exit(1);
'
systemctl is-active --quiet nginx
nginx -t
node scripts/ops/host-health.mjs
node scripts/ops/public-health.mjs --attempts 3 --interval 5
if [[ -f /etc/systemd/system/webag-preview.service ]]; then
  systemctl is-active --quiet webag-preview
  node scripts/ops/public-health.mjs --preview --attempts 3 --interval 5
fi
echo "✓ PM2、Nginx、磁盘、备份、HTTP 服务与 WebSocket 均正常"
