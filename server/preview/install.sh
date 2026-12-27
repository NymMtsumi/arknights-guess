#!/usr/bin/env bash
# 仅手动安装已审查的提交。不会复制 .env、玩家数据或生产的 node_modules。
set -euo pipefail
umask 022
sha=${1:?full reviewed commit SHA}
[[ $sha =~ ^[0-9a-f]{40}$ && $# == 1 && $(id -u) == 0 ]]
[[ $(git rev-parse --verify "$sha^{commit}") == "$sha" ]]
base=/opt/webag-preview
unit=/etc/systemd/system/webag-preview.service
dest="$base/releases/$sha"
install -d -m 755 "$base" "$base/releases"
exec 9>"$base/.install.lock"
flock -n 9
old=$(readlink "$base/current" || true)
if [[ -n $old ]]; then
  [[ $old == "$base"/releases/* && -d $old ]]
  curl -fsS --max-time 5 http://127.0.0.1:3102/stats | node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const fields = ["connections", "rooms", "playing", "parties", "partyPlaying", "dailyPlaying"];
    const stats = JSON.parse(readFileSync(0,"utf8"));
    if (fields.some(key => stats[key] !== 0)) throw new Error("Preview busy");
  '
else
  [[ ! -e $base/current && ! -e $unit ]]
fi
if [[ ! -d $dest ]]; then
  tmp=$(mktemp -d "$base/releases/.install-XXXXXXXX")
  trap '[[ -z ${tmp:-} || ! -d $tmp ]] || rm -rf -- "$tmp"' EXIT
  git archive "$sha" package.json package-lock.json server shared | tar -x -C "$tmp"
  (
    cd "$tmp"
    npm ci --workspace server --omit=dev --no-audit --no-fund
    printf 'WEBAG_RELEASE=%s\n' "$sha" >release.env
    [[ ! -e .env && ! -e data.db && ! -e server/node_modules ]]
    chmod -R a+rX,go-w .
  )
  mv -T -- "$tmp" "$dest"
  tmp=
fi
switch_release() {
  local source=$1
  install -m 644 "$source/server/preview/webag-preview.service" "$unit" || return 1
  ln -s "$source" "$base/.next-$$" || return 1
  mv -Tf -- "$base/.next-$$" "$base/current" || return 1
  systemctl daemon-reload || return 1
  systemctl restart webag-preview || return 1
  for _ in {1..15}; do
    if curl -fsS --max-time 3 http://127.0.0.1:3102/api/health 2>/dev/null | node -e '
      const h = JSON.parse(require("node:fs").readFileSync(0, "utf8") || "{}");
      if (!(h.environment === "preview" && h.ok && h.characters && h.db && h.commit === process.argv[1])) process.exit(1)
    ' "${source##*/}"; then return 0; fi
    sleep 1
  done
  return 1
}
if ! switch_release "$dest"; then
  if [[ -n $old ]]; then switch_release "$old"; else
    systemctl stop webag-preview
    rm -f -- "$base/current" "$unit"
    systemctl daemon-reload
  fi
  exit 1
fi
systemctl enable webag-preview
echo "Preview ready on loopback $sha"
