#!/usr/bin/env bash
# 只发布来自 main 且通过 CI 的指定提交。回滚只涉及代码及依赖。
set -Eeuo pipefail
umask 077
ROOT=${WEBAG_ROOT:-$(cd "$(dirname "$0")/.." && pwd -P)}
cd "$ROOT"
target=${1:?expected full commit}
[[ "$target" =~ ^[0-9a-f]{40}$ && $# -le 2 ]] || exit 64
if [[ ${2:-} == --background ]]; then
  # 与发起 webhook 的 Node 进程分离，避免重启时 PM2 清除检查进程。
  nohup bash "$ROOT/server/deploy.sh" "$target" </dev/null >>deploy.log 2>&1 &
  exit 0
fi
[[ $# == 1 && -f data.db && -d logs && -d node_modules && ! -d server/node_modules ]] || exit 65
exec >>deploy.log 2>&1
log() { printf '[deploy] %s %s\n' "$(date -Iseconds)" "$*"; }
exec 9>.deploy.lock
flock -n 9 || { log "Deployment busy, rejected $target"; exit 1; }
old=$(git rev-parse HEAD)
app=${PM2_APP_NAME:-liyiba}
stage=$(mktemp -d "$(dirname "$ROOT")/.webag-release.XXXXXXXX")
saved=0
switched=0
restarted=0
marker=0
finish() {
  rc=$?
  trap - EXIT
  set +e
  if (( rc != 0 )); then
    log "FAILED $target (exit $rc)"
    restore=0
    if (( switched )); then
      log "Rolling back code to $old"
      git diff --quiet HEAD -- && git reset --keep "$old" || restore=1
    fi
    if (( saved )); then
      if [[ -d node_modules ]]; then mv -- node_modules "$stage/rejected" || restore=1; fi
      if [[ ! -e node_modules ]]; then mv -- "$stage/previous" node_modules || restore=1; else restore=1; fi
    fi
    if (( restarted && !restore )); then
      pm2 restart "$app" 9>&- 8>&- || restore=1
      verify "$old" || restore=1
    fi
    if (( restore )); then
      log "Rollback needs attention. Preserved $stage"
      exit 1
    fi
    if (( switched || saved )); then log "Rollback checked $old"; fi
  fi
  if (( marker )); then rm -f -- logs/restarting; fi
  # 此目录仅由上面的 mktemp 产生，不遍历或清理工作树中的其它文件。
  [[ $stage == "$(dirname "$ROOT")"/.webag-release.???????? && ! -L $stage ]] && rm -rf -- "$stage"
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM
verify() {
  local sha=$1
  for _ in {1..12}; do
    if [[ -n ${WEBAG_LEGACY_HEAD:-} && $sha == "$WEBAG_LEGACY_HEAD" ]]; then
      if curl -fsS --max-time 4 http://127.0.0.1:3001/api/health | grep -q '"ok":true'; then return 0; fi
    elif node --input-type=module - "$sha" <<'JS' 2>/dev/null
import { checkService } from './scripts/ops/host-health.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const local = await checkService('http://127.0.0.1:3001', process.argv[2]);
const proxy = await checkService('http://127.0.0.1', process.argv[2]);
const expected = createHash('sha256').update(readFileSync('server/characters.json')).digest('hex');
if (local.dataVersion !== expected || proxy.dataVersion !== expected) process.exit(1);
JS
    then return 0; fi
    sleep 2
  done
  return 1
}

log "Requested $old -> $target"
git diff --quiet HEAD -- || { log 'Tracked files changed, refusing deployment'; exit 1; }
if [[ $old == "$target" ]]; then verify "$target"; log "Already healthy $target"; exit 0; fi
git fetch -q --no-tags origin refs/heads/main
[[ $(git rev-parse FETCH_HEAD) == "$target" ]] || { log 'Stale request'; exit 1; }
git merge-base --is-ancestor "$old" "$target"
mkdir "$stage/src"
git archive "$target" server shared scripts package.json package-lock.json | tar -x -C "$stage/src"
(
  cd "$stage/src"
  node scripts/checks/check-server.mjs
  npm ci --workspace server --omit=dev --no-audit --no-fund
  [[ ! -d server/node_modules ]]
  node -e "require('better-sqlite3'); require('socket.io'); require('bcryptjs'); require('jsonwebtoken'); require('nodemailer')"
)
# 使用旧版已验证的备份工具，先在内存副本上试迁移。
backup() {
  local msg name
  msg=$(flock -w 90 logs/backup.lock timeout 240 node server/backup-db.cjs)
  name=${msg##* }
  [[ $name =~ ^data\.db\.bak-[0-9.-]+-[0-9a-f]{8}$ && -s $name ]] || return 1
  log "Backup OK $name"
  node "$stage/src/scripts/ops/rehearse-schema.mjs" "$ROOT/$name"
}
backup
idle=(node "$stage/src/scripts/ops/idle.mjs")
if [[ -n ${WEBAG_LEGACY_HEAD:-} && $old == "$WEBAG_LEGACY_HEAD" ]]; then idle+=(--legacy); fi
# 有房间、连接或未结束的每日挑战时保持原服务运行。超时中止，不强制重启。
for attempt in {1..240}; do
  if "${idle[@]}"; then break; else rc=$?; fi
  [[ $rc == 2 && $attempt -lt 240 ]] || { log 'Not idle or stats unavailable'; exit 1; }
  if (( attempt == 1 )); then log 'Waiting for games to finish'; fi
  sleep 15
done
git fetch -q --no-tags origin refs/heads/main
[[ $(git rev-parse FETCH_HEAD) == "$target" && $(git rev-parse HEAD) == "$old" ]]
git diff --quiet HEAD --
if (( attempt > 1 )); then backup; fi
exec 8>logs/backup.lock
flock -w 90 8
"${idle[@]}"
touch logs/restarting
marker=1
sleep 2
"${idle[@]}"
git merge --ff-only --no-edit "$target"
switched=1
mv -- node_modules "$stage/previous"
saved=1
mv -- "$stage/src/node_modules" node_modules
"${idle[@]}"
restarted=1
pm2 restart "$app" 9>&- 8>&-
verify "$target"
rm -f -- logs/restarting
marker=0
log "Health check PASSED $target"
log "=== Deploy OK ==="
