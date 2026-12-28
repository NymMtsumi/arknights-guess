#!/usr/bin/env bash
# Linux 隔离测试。只在临时 Git 仓库执行真实切换、依赖移动与回滚，外部服务全部替身。
set -euo pipefail
umask 077
source_file=$(cd "$(dirname "$0")/.." && pwd -P)/server/deploy.sh
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
export HOME="$work" GIT_CONFIG_NOSYSTEM=1
unset GIT_DIR GIT_WORK_TREE WEBAG_ROOT WEBAG_LEGACY_HEAD PM2_APP_NAME
mkdir bin
export PATH="$work/bin:/usr/bin:/bin"
cat >bin/node <<'NODE'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  server/backup-db.cjs)
    if [[ $SCENARIO == backup ]]; then exit 1; fi
    name=data.db.bak-2026-12-27-00-00-00.111-aaaaaaaa
    printf 'snapshot' >"$name"
    echo "[backup] OK: $name";;
  */idle.mjs)
    if [[ $SCENARIO == busy ]]; then exit 2; fi;;
  --input-type=module)
    cat >/dev/null
    if [[ $SCENARIO == unhealthy && $3 == "$NEW" ]]; then exit 1; fi;;
esac
NODE
cat >bin/npm <<'NPM'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == ci && ! -e data.db && ! -e .env ]]
mkdir node_modules
echo updated >node_modules/marker
NPM
cat >bin/pm2 <<'PM2'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == restart && $2 == liyiba ]]
git rev-parse HEAD >>restarts
PM2
cat >bin/sleep <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x bin/*
[[ $(command -v pm2) == "$work/bin/pm2" && $(command -v node) == "$work/bin/node" ]]
git init -q -b main upstream
(
  cd upstream
  git config user.email test@example.invalid
  git config user.name Test
  mkdir server shared scripts
  cp "$source_file" server/deploy.sh
  printf '{}' >package.json
  printf '{}' >package-lock.json
  echo v1 >shared/rules
  echo v1 >scripts/test
  git add .
  git commit -qm v1
)
git clone -q upstream service
echo v2 >upstream/shared/rules
git -C upstream commit -qam v2
export NEW=$(git -C upstream rev-parse HEAD)
cd service
OLD=$(git rev-parse HEAD)
mkdir logs node_modules
echo original >node_modules/marker
echo permanent >data.db
echo unchanged >.env
for scenario in busy backup dirty unhealthy; do
  if [[ $scenario == dirty ]]; then echo local >shared/rules; fi
  if SCENARIO="$scenario" bash server/deploy.sh "$NEW"; then echo "Should have stopped: $scenario"; exit 1; fi
  if [[ $scenario == dirty ]]; then
    [[ $(cat shared/rules) == local ]]
    git restore -- shared/rules
  fi
  [[ $(git rev-parse HEAD) == "$OLD" && $(cat node_modules/marker) == original && ! -e logs/restarting ]]
  [[ $(cat data.db) == permanent && $(cat .env) == unchanged ]]
  if [[ $scenario != unhealthy ]]; then [[ ! -e restarts ]]; fi
  echo "OK $scenario"
done
[[ $(cat restarts) == "$(printf '%s\n%s' "$NEW" "$OLD")" ]]
SCENARIO=ok bash server/deploy.sh "$NEW"
[[ $(git rev-parse HEAD) == "$NEW" && $(cat node_modules/marker) == updated && ! -e logs/restarting ]]
SCENARIO=ok bash server/deploy.sh "$NEW"
[[ $(wc -l <restarts) == 3 && $(cat data.db) == permanent && $(cat .env) == unchanged ]]
echo 'OK switch, rollback and idempotence'
