// 预览进程只提供游客对战与游戏接口。新增接口默认关闭。
const guestRoutes = new Set([
  'GET /api/health', 'GET /api/version', 'GET /stats', 'GET /api/announcements',
  'GET /api/guest-identity', 'GET /api/leaderboard', 'GET /api/daily/status',
  'GET /api/daily/leaderboard', 'POST /api/daily/guess',
  'POST /api/heartbeat', 'POST /api/save-game',
]);

export function previewAllowed(method, path) {
  return guestRoutes.has(method + ' ' + path);
}

export function previewOrigin(origin) {
  return typeof origin === 'string' &&
    /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.arknights-guess\.pages\.dev$/i.test(origin);
}
