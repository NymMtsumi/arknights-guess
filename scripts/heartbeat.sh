#!/usr/bin/env bash
# 复用已有的每分钟心跳。连续三次失败告警，恢复后清除。
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p logs
if failure=$(timeout 20 node scripts/ops/host-health.mjs 2>&1); then
  echo 0 >logs/heartbeat-fail-count
  rm -f -- logs/ALERT
  exit 0
fi
previous=$(cat logs/heartbeat-fail-count 2>/dev/null || echo 0)
[[ $previous =~ ^[0-9]+$ ]] || previous=0
current=$((previous + 1))
echo "$current" >logs/heartbeat-fail-count
stamp=$(date -Iseconds)
printf '[%s] heartbeat #%d %s\n' "$stamp" "$current" "${failure:-timeout}" >>logs/heartbeat.log
if (( current >= 3 )); then
  printf '[%s] ALERT after %d checks: %s\n' "$stamp" "$current" "${failure:-timeout}" >logs/ALERT
fi
exit 1
