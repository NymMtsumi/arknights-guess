import { jsonResponse, sanitizeString } from '../utils.js';
import { rankingQuery } from '../database/rankings.js';

const MODES = new Set(['single', 'multi', 'turtle', 'bot']);
const LEVELS = new Set(['easy', 'medium', 'hard', 'nightmare']);

export function registerLeaderboard({ db, getClientIP, checkRateLimit }) {
  // 每个模式和难度只缓存前 100 名，避免由任意 limit 和 difficulty 生成无界缓存。
  const cache = new Map();
  function cached(key, limit, query) {
    const entry = cache.get(key);
    if (entry && Date.now() - entry.at < 60_000) return entry.rows.slice(0, limit);
    const rows = query();
    cache.set(key, { rows, at: Date.now() });
    return rows.slice(0, limit);
  }
  function invalidateLeaderboardCache(mode) {
    if (!mode) return cache.clear();
    for (const key of cache.keys()) if (key.startsWith(mode + ':')) cache.delete(key);
  }
  function pageSize(params) {
    return Math.max(1, Math.min(100, parseInt(params.get('limit'), 10) || 50));
  }

  function handleLeaderboard(req, res) {
    if (!checkRateLimit('lb:' + getClientIP(req), 30, 60_000)) {
      return jsonResponse(res, { error: '请求过于频繁，请稍后再试' }, 429);
    }
    const params = new URL(req.url, 'http://localhost').searchParams;
    const rawMode = sanitizeString(params.get('mode') || '', 10);
    const rawLevel = sanitizeString(params.get('difficulty') || '', 20);
    const mode = MODES.has(rawMode) ? rawMode : 'single';
    const level = LEVELS.has(rawLevel) ? rawLevel : '';
    const leaderboard = cached(mode + ':' + level, pageSize(params), () => {
      const { sql, params: bindings } = rankingQuery(mode, level, 100);
      return db.prepare(sql).all(...bindings).map((row, i) => ({
        rank: i + 1, username: row.username, displayId: row.display_id || null,
        nickname: row.nickname || null, displayName: row.nickname || row.username,
        wins: row.wins, totalGames: row.totalGames, totalGuesses: row.totalGuesses, winRate: row.winRate,
      }));
    });
    return jsonResponse(res, { leaderboard });
  }

  function handleDailyLeaderboard(req, res) {
    if (!checkRateLimit('dlb:' + getClientIP(req), 30, 60_000)) {
      return jsonResponse(res, { error: '请求过于频繁，请稍后再试' }, 429);
    }
    const params = new URL(req.url, 'http://localhost').searchParams;
    const date = new Date().toISOString().slice(0, 10);
    const key = 'daily:' + date;
    if (!cache.has(key)) invalidateLeaderboardCache('daily');
    const leaderboard = cached(key, pageSize(params), () => db.prepare(`
      SELECT u.username, u.nickname, g.guess_count, g.timestamp
        FROM games g INNER JOIN users u ON u.id = g.user_id
       WHERE g.mode = 'daily' AND g.daily_date = ? AND g.won = 1
       ORDER BY g.guess_count, g.timestamp, g.id
       LIMIT 100
    `).all(date).map((row, i) => ({
      rank: i + 1, username: row.username, displayName: row.nickname || row.username,
      guessCount: row.guess_count, timestamp: row.timestamp,
    })));
    return jsonResponse(res, { date, leaderboard });
  }

  return { handleLeaderboard, handleDailyLeaderboard, invalidateLeaderboardCache };
}
