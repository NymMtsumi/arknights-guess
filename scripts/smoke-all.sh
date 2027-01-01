#!/usr/bin/env bash
# npm run smoke:all 先跑逻辑和接口测试，再共用一次本地构建运行浏览器测试。
# ⚠️ 这里**故意不设** NODE_OPTIONS="--require tests/_dns-preload.cjs"：
#    那个垫片只治「本机默认 DNS 解析器对 resolveMx 返回 EREFUSED」这一种环境病，
#    CI runner 与线上都正常。写进来会把「DNS 坏了」伪装成「通过」（垫片文件头自己写了）。
#    本地遇到注册请求 400「邮箱域名无效」时，手动加 NODE_OPTIONS 跑单测即可。
set -euo pipefail
cd "$(dirname "$0")/.."

BACKEND_PORT="${SMOKE_BACKEND_PORT:-3101}"
export NEXT_PUBLIC_WS_URL="http://localhost:${BACKEND_PORT}"

# ── 构建前：不需要静态产物的测试 ──

echo "==> 海龟汤引擎/store 逻辑（纯 node，无后端）"
node tests/turtle-store-test.mjs

echo "==> 人机大脑与定标（纯 node，穷举候选池）"
node tests/bot-engine-test.mjs

echo "==> 认证链路冒烟（API）"
node tests/auth-smoke.mjs
node --test tests/history-test.mjs tests/daily-report-test.mjs

echo "==> 管理面板冒烟（API）"
node tests/admin-smoke.mjs

echo "==> 海龟汤专属榜冒烟（API）"
node tests/turtle-leaderboard-test.mjs

echo "==> 人机专属榜冒烟（API）"
node tests/bot-leaderboard-test.mjs

# 2026-10-17 加：猜测序列落库（`games.guess_log`）。训练数据的唯一来源，
# 而它由客户端上报 —— 白名单/截断写错不会报任何错，只会静默污染样本库。
echo "==> 猜测序列落库冒烟（API）"
node tests/guess-log-test.mjs
node tests/guess-log-daily-test.mjs

echo "==> 多人重连冒烟（Socket）"
node tests/multi-reconnect-smoke.mjs

echo "==> 构建前端（NEXT_PUBLIC_WS_URL=${NEXT_PUBLIC_WS_URL}）"
npm run build

# ── 构建后：UI 级测试复用同一份产物 ──

echo "==> 单人/每日/排行榜/统计冒烟（UI）"
node tests/solo-smoke.mjs

echo "==> 每日战报、分享与跨日恢复（UI）"
node tests/daily-result-smoke.mjs
node tests/daily-recovery-smoke.mjs

echo "==> 单人自建房冒烟（UI）"
node tests/solo-custom-smoke.mjs

echo "==> 多人对战冒烟（UI）"
node tests/multiplayer-smoke.mjs

echo "==> 多人画师词条冒烟（UI）"
node tests/multi-artist-smoke.mjs

echo "==> 派对模式冒烟（UI）"
node tests/party-smoke.mjs

echo "==> 派对画师词条冒烟（UI）"
node tests/party-artist-smoke.mjs

echo "==> 海龟汤页面冒烟（UI）"
node tests/turtle-smoke.mjs

echo "==> 人机对战页面冒烟（UI）"
node tests/bot-smoke.mjs

echo "==> 推理档案、历史补发、陈列与导出（UI）"
node tests/achievements-smoke.mjs

echo "==> 全路由横切冒烟（UI，15 路由 × 3 档）"
node tests/routes-smoke.mjs

echo "==> 页面动效、静态资源和插画回退（UI）"
node tests/render-budget.mjs

echo "==> 跨页导航、颜色对比、登录与快速切榜（UI）"
node tests/navigation-smoke.mjs

echo "✅ 全模块冒烟通过"
