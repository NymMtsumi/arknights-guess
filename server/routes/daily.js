import { sanitizeString, parseCookies, parseBody, jsonResponse, generateKey } from '../utils.js';
import { pickDailyTarget } from '../characters.js';
import { findCharByName, compareGuess, isWin } from '../game-engine.js';
import { DAILY_COLUMNS, DAILY_MAX_GUESSES } from '../../shared/game-rules.js';
import { dailyGrid, dailyProgress, todayResult } from '../services/daily-report.js';
import { guessLogFromNames } from '../services/guess-log.js';
import { settlementRewards } from '../services/achievements.js';

function guestCookie(key) {
  return key ? { 'Set-Cookie': 'player_key=' + key + '; SameSite=Lax; Secure; Path=/; Max-Age=94608000; HttpOnly' } : {};
}

// 同一日期的登录账号和游客使用独立命名空间，不能直接把数字用户 ID 与游客键混用。
function boardKey(userId, pk, date) {
  if (userId) return 'u:' + userId + ':' + date;
  return pk ? 'p:' + pk + ':' + date : '';
}

export function registerDailyRoutes({ db, verifyToken, checkRateLimit, getClientIP, invalidateLeaderboardCache }) {
  // 只保存已确认过至少一猜、尚未结束的棋盘。数据库负责已结算的局。
  const dailySessions = new Map();
  // 超时后保留到 UTC 日切，避免清扫重新发放机会。重启仍会清空未结束的局。
  const dailyVoided = new Map();
  // 两个时间常量可由环境变量覆盖，**仅供测试**：默认值即线上行为，不设变量时逐字不变。
  // 没有这两个口子的话，「会话被清扫后不再发放次数」那段逻辑只能等满 1 小时才观察得到，
  // 等于永远不会有自动化覆盖 —— 而它正是挡住「挂机刷当日排行榜」的那道门。
  // 用 `||` 而非 `??`：环境变量给 0 或非数字时回落到默认值，不会把 TTL 变成 0。
  const SESSION_TTL = Number(process.env.DAILY_SESSION_TTL_MS) || 3600_000; // 1 小时后清理
  const SWEEP_INTERVAL = Number(process.env.DAILY_SWEEP_INTERVAL_MS) || 300_000; // 每 5 分钟

  // 定期清理过期会话
  const sweep = setInterval(() => {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    for (const [key, sess] of dailySessions) {
      if (!key.endsWith(':' + today)) {
        dailySessions.delete(key);
      } else if (now - sess.lastActiveAt > SESSION_TTL) {
        dailyVoided.set(key, today);
        dailySessions.delete(key);
      }
    }
    for (const [key, date] of dailyVoided) if (date !== today) dailyVoided.delete(key);
  }, SWEEP_INTERVAL);

  // 显式携带登录令牌时，读写都使用同一账号。过期后不能借游客 Cookie 继续操作。
  function accountFor(req, res) {
    const header = req.headers.authorization;
    if (!header) return null;
    const claims = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
    const user = claims && db.prepare('SELECT id, banned_at, token_version, player_key FROM users WHERE id = ?').get(claims.userId);
    if (!user?.player_key || (claims.tokenVersion || 0) !== (user.token_version || 0)) {
      jsonResponse(res, { error: '登录已过期，请重新登录' }, 401);
      return undefined;
    }
    if (user.banned_at) {
      jsonResponse(res, { error: '账号已被封禁' }, 403);
      return undefined;
    }
    return user;
  }

  // ===== GET /api/daily/status =====
  async function handleDailyStatus(req, res) {
    const ip = getClientIP(req);
    if (!checkRateLimit(`dstatus:${ip}`, 30, 60_000)) {
      return jsonResponse(res, { error: '请求过于频繁，请稍后再试' }, 429);
    }

    const now = new Date();
    const dailyDate = now.toISOString().slice(0, 10);

    const account = accountFor(req, res);
    if (account === undefined) return;
    const userId = account?.id;

    // 与 guess 的显式 player_key 优先级一致。所有读取（含历史）都先排除账号的访客键。
    const cookies = parseCookies(req.headers.cookie || '');
    let pk = sanitizeString(req.headers['x-player-key'] || '', 64) || cookies.player_key;
    // 首次游客先领身份再开放提交。旧 Cookie、已有标识和账号键均不回显。
    // 仅读取状态不占用对局，也不写入 games。
    const freshKey = !userId && !pk ? generateKey() : null;
    if (!userId && pk && db.prepare('SELECT id FROM users WHERE player_key = ?').get(pk)) pk = '';
    const result = todayResult(db, userId, pk, dailyDate);
    const played = !!result;

    const sessionKey = boardKey(userId, pk, dailyDate);
    const session = !played && sessionKey ? dailySessions.get(sessionKey) : null;
    const voided = !played && !session && !!sessionKey && dailyVoided.has(sessionKey);
    // 刷新/重连续期，内部计时只用于落库。
    if (session) session.lastActiveAt = now.getTime();
    return jsonResponse(res, {
      date: dailyDate,
      serverNow: now.getTime(),
      player_key: freshKey || undefined,
      progress: dailyProgress(db, userId, pk, dailyDate),
      played,
      voided: voided || undefined,
      inProgress: session ? true : undefined,
      remainingGuesses: session ? DAILY_MAX_GUESSES - session.history.length : undefined,
      guessCount: session?.history.length,
      history: session?.history.map(({ name, comparisons }) => ({ name, comparisons })),
      ...(result ? { result } : {}),
    }, 200, guestCookie(freshKey));
  }

  // ===== POST /api/daily/guess =====
  async function handleDailyGuess(req, res) {
    const ip = getClientIP(req);
    if (!checkRateLimit(`dguess:${ip}`, 30, 60_000)) {
      return jsonResponse(res, { error: '请求过于频繁，请稍后再试' }, 429);
    }

    const body = await parseBody(req);
    const giveUp = body?.giveUp === true;
    const name = sanitizeString(body?.name, 100);
    if (!giveUp && !name) {
      return jsonResponse(res, { error: '请提供干员名称' }, 400);
    }

    const account = accountFor(req, res);
    if (account === undefined) return;
    const userId = account?.id;
    let player_key = account?.player_key || sanitizeString(body.player_key, 64) || parseCookies(req.headers.cookie).player_key;
    // 兼容不先读状态的旧客户端。
    const newPlayerKey = !userId && !player_key ? generateKey() : null;
    if (newPlayerKey) player_key = newPlayerKey;

    // 游客不能使用已认领的账号键提交答案。
    if (!userId) {
      const pkOwner = db.prepare('SELECT id FROM users WHERE player_key = ?').get(player_key);
      if (pkOwner) {
        return jsonResponse(res, { error: '请先登录' }, 401);
      }
    }

    const extraHeaders = guestCookie(newPlayerKey);
    const now = new Date();
    const dailyDate = now.toISOString().slice(0, 10);

    // 旧客户端可以省略日期，带日期的旧标签页不能消耗下一题的机会。
    if (body.date !== undefined && body.date !== dailyDate) {
      return jsonResponse(res, { error: '挑战日期已更新', expiredDate: true }, 409);
    }
    const alreadyDone = () => userId
      ? db.prepare('SELECT id FROM games WHERE user_id = ? AND daily_date = ?').get(userId, dailyDate)
      : db.prepare('SELECT id FROM games WHERE player_key = ? AND daily_date = ? AND user_id IS NULL').get(player_key, dailyDate);
    if (alreadyDone()) {
      return jsonResponse(res, { error: '今日已挑战' }, 409, extraHeaders);
    }

    const sessionKey = boardKey(userId, player_key, dailyDate);
    const session = dailySessions.get(sessionKey);
    if (!session && dailyVoided.has(sessionKey)) {
      return jsonResponse(res, { error: '今日挑战已结束，请明天再来', voided: true }, 409, extraHeaders);
    }
    const target = session?.target ?? findCharByName(pickDailyTarget('hard').name);
    if (!target) return jsonResponse(res, { error: '服务器数据异常，请稍后再试' }, 500, extraHeaders);

    // 下一步用新数组构造。结算写库失败时 Map 仍指向上次确认的棋盘，可原样重试。
    const previous = session?.history ?? [];
    const startedAt = session?.startedAt ?? now.getTime();
    let history = previous;
    let comparisons;
    let won = false;
    if (!giveUp) {
      const guessed = findCharByName(name);
      if (!guessed) return jsonResponse(res, { error: '未找到该干员' }, 400, extraHeaders);
      if (previous.some(step => step.name === guessed.name)) {
        return jsonResponse(res, { error: '已猜过该干员' }, 400, extraHeaders);
      }
      if (previous.length >= DAILY_MAX_GUESSES) {
        return jsonResponse(res, { error: '游戏已结束' }, 409, extraHeaders);
      }
      const feedback = compareGuess(target, guessed, { includeArtist: false });
      comparisons = Object.fromEntries(DAILY_COLUMNS.map(key => [key, feedback[key]]));
      history = [...previous, { name: guessed.name, comparisons, elapsed: now.getTime() - startedAt }];
      won = isWin(target, guessed);
    }

    const guessCount = history.length;
    if (!giveUp && !won && guessCount < DAILY_MAX_GUESSES) {
      dailySessions.set(sessionKey, { target, history, startedAt, lastActiveAt: now.getTime() });
      return jsonResponse(res, {
        won: false,
        comparisons,
        remainingGuesses: DAILY_MAX_GUESSES - guessCount,
        guessCount,
        player_key: newPlayerKey || undefined,
      }, 200, extraHeaders);
    }

    const guessLog = guessLogFromNames(history.map(step => step.name), history.map(step => step.elapsed));
    const saved = db.transaction(() => {
      if (alreadyDone()) return false;
      const result = db.prepare(
        'INSERT INTO games (player_key, user_id, won, guess_count, difficulty, target_name, timestamp, mode, daily_date, guess_log) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(player_key, userId || null, Number(won), guessCount, 'hard', target.name, now.toISOString(), 'daily', dailyDate, guessLog);
      return result.lastInsertRowid;
    })();
    dailySessions.delete(sessionKey);
    invalidateLeaderboardCache('daily');
    if (!saved) return jsonResponse(res, { error: '今日已挑战' }, 409, extraHeaders);
    return jsonResponse(res, {
      date: dailyDate,
      rewards: settlementRewards(db, userId, saved),
      progress: dailyProgress(db, userId, player_key, dailyDate),
      grid: dailyGrid(history),
      won,
      lost: !won,
      gaveUp: giveUp || undefined,
      guessCount,
      comparisons,
      target: { id: target.id, name: target.name },
      player_key: newPlayerKey || undefined,
    }, 200, extraHeaders);
  }

  function activeDailyGames() {
    const today = new Date().toISOString().slice(0, 10);
    let active = 0;
    for (const key of dailySessions.keys()) {
      if (key.endsWith(':' + today)) active++;
    }
    return active;
  }

  return { handleDailyStatus, handleDailyGuess, activeDailyGames, stopDailySweep: () => clearInterval(sweep) };
}
