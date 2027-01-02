import { sanitizeString, parseCookies, parseBody, jsonResponse, generateKey, normalizeTimestamp } from '../utils.js';
import { findCharByName } from '../game-engine.js';
import { sanitizeGuessLog } from '../services/guess-log.js';
import { settlementRewards } from '../services/achievements.js';
import { registerDailyRoutes } from './daily.js';
import { registerLeaderboard } from './leaderboard.js';
import { ALL_ATTR_KEYS, ROUND_TIME_PRESETS, ROUND_TIME } from '../../shared/game-rules.js';

export function registerGameRoutes({ db, verifyToken, checkRateLimit, getClientIP }) {
  const deps = { db, verifyToken, checkRateLimit, getClientIP };
  const rankings = registerLeaderboard(deps);
  const daily = registerDailyRoutes({ ...deps, invalidateLeaderboardCache: rankings.invalidateLeaderboardCache });

  // ===== POST /api/save-game =====
  async function handleSaveGame(req, res) {
    const ip = getClientIP(req);
    if (!checkRateLimit(`save:${ip}`, 30, 60_000)) {
      return jsonResponse(res, { error: '请求过于频繁，请稍后再试' }, 429);
    }

    const body = await parseBody(req);
    let player_key = typeof body.player_key === 'string' ? body.player_key.trim() : '';
    const won = body.won;
    const guessCount = Number.isInteger(body.guessCount) ? body.guessCount : -1;
    // 海龟汤的**提问**次数（与 guessCount 同属一个 24 次池子的另一个计数器）。
    // 只有海龟汤会送，其余模式不送 → null。用 null 而不是 -1 当「没送」的哨兵：
    // 它要原样落进可空列，而 -1 是个会污染榜的合法整数。
    const questionCount = body.questionCount === undefined || body.questionCount === null
      ? null
      : (Number.isInteger(body.questionCount) ? body.questionCount : -1);
    const mode = sanitizeString(body.mode || 'single', 10);
    let difficulty = sanitizeString(body.difficulty || 'hard', 20);
    const targetName = sanitizeString(body.targetName || '', 100);
    // 猜测序列（可选）：见文件头 sanitizeGuessLog 的说明。没有就是 NULL。
    const guessLog = sanitizeGuessLog(body.guesses);

    // 每日挑战走独立端点 /api/daily/guess（服务端追踪并校验猜测序列），
    // save-game 不接收 daily 存档，防止伪造每日排行榜
    if (mode === 'daily') {
      return jsonResponse(res, { error: '每日挑战请通过 /api/daily/guess 提交' }, 400);
    }

    // 验证 mode 合法性
    // turtle = 海龟汤（盲盒变体）。它走「只进专属榜」的口径：
    // 落库供 /api/leaderboard?mode=turtle 聚合，但不进个人战绩（见 routes/user.js 的谓词）。
    // bot = 人机对战。同样只进专属榜、不进个人战绩（用户拍板：「人机对局不计入个人总战绩」）；
    //       difficulty 列存的是**人机档位**（easy/medium/hard = 低/中/高级人机，
    //       nightmare = 噩梦 —— 2026-10-18 新增的第 4 档，只有 bot 模式有）。
    //       所以它**不能**走下面的默认分支：那里只认经典三档，nightmare 会被 400 掉。
    //       见下方 `mode === 'bot'` 单开的分支。
    if (!['single', 'multi', 'custom', 'turtle', 'bot'].includes(mode)) {
      return jsonResponse(res, { error: 'mode 必须是 single、multi、custom、turtle 或 bot' }, 400);
    }

    let timestamp = normalizeTimestamp(body.timestamp);

    // 多人/自定义模式额外数据（BO 格式、比分、小局详情、房间配置）
    // 白名单字段提取 + 清洗（防存储型 XSS / 超大 JSON 灌库）
    let multiData = null;
    if ((mode === 'multi' || mode === 'custom') && body.multiData && typeof body.multiData === 'object') {
      const md = body.multiData;
      const clean = {
        bestOf: Number.isInteger(md.bestOf) && md.bestOf >= 1 && md.bestOf <= 7 ? md.bestOf : 0,
        myScore: Number.isInteger(md.myScore) && md.myScore >= 0 ? md.myScore : 0,
        opponentScore: Number.isInteger(md.opponentScore) && md.opponentScore >= 0 ? md.opponentScore : 0,
        // 剥离 HTML 标签（防存储型 XSS 注入；前端 React 文本渲染已二次转义，此处为纵深防御）
        opponentName: sanitizeString(typeof md.opponentName === 'string' ? md.opponentName.replace(/<[^>]*>/g, '') : '', 40),
      };
      if (Array.isArray(md.rounds)) {
        clean.rounds = md.rounds.slice(0, 60).map(r => ({
          won: !!r?.won,
          guessCount: Number.isInteger(r?.guessCount) && r.guessCount >= 0 ? r.guessCount : 0,
        }));
      }
      if (mode === 'custom') {
        if (Array.isArray(md.attributes)) {
          // 自定义房存档白名单：含 artist（可选词条只在自定义房出现）
          clean.attributes = [...new Set(md.attributes.filter(a => typeof a === 'string' && ALL_ATTR_KEYS.includes(a)))];
        }
        clean.maxGuesses = Number.isInteger(md.maxGuesses) && md.maxGuesses >= 1 && md.maxGuesses <= 15 ? md.maxGuesses : 8;
        clean.roundTime = ROUND_TIME_PRESETS.includes(md.roundTime) ? md.roundTime : ROUND_TIME;
        clean.difficulty = ['easy', 'medium', 'hard'].includes(md.difficulty) ? md.difficulty : 'hard';
      }
      const serialized = JSON.stringify(clean);
      if (serialized.length <= 16384) multiData = serialized; // 超过 16KB 丢弃
    }

    if (mode === 'multi') {
      if (difficulty !== 'multi') difficulty = 'multi';
    } else if (mode === 'custom') {
      // 自定义房：难度仅影响题库，校验为 easy|medium|hard（同单人）
      if (!['easy', 'medium', 'hard'].includes(difficulty)) {
        return jsonResponse(res, { error: 'difficulty 必须是 easy、medium 或 hard' }, 400);
      }
    } else if (mode === 'bot') {
      // 人机档位：easy/medium/hard = 低/中/高级人机；nightmare = 噩梦（2026-10-18 新增第 4 档）。
      // ⚠️ 只有 bot 模式放行 nightmare —— 经典/每日/多人/海龟汤仍是三档，错误文案也不变。
      if (!['easy', 'medium', 'hard', 'nightmare'].includes(difficulty)) {
        return jsonResponse(res, { error: 'difficulty 必须是 easy、medium、hard 或 nightmare（人机档位）' }, 400);
      }
    } else if (!['easy', 'medium', 'hard'].includes(difficulty)) {
      return jsonResponse(res, { error: 'difficulty 必须是 easy、medium 或 hard' }, 400);
    }

    let newPlayerKey = null;
    if (!player_key) {
      const cookies = parseCookies(req.headers.cookie || '');
      if (cookies.player_key) {
        player_key = cookies.player_key;
      } else {
        player_key = generateKey();
        newPlayerKey = player_key;
      }
    }

    if (typeof won !== 'boolean') {
      return jsonResponse(res, { error: 'won 必须是布尔值' }, 400);
    }
    if (guessCount < 0) {
      return jsonResponse(res, { error: 'guessCount 不能为负数' }, 400);
    }
    // 赢了不可能 0 次猜测（单人/海龟汤）；多人/自定义允许 0 次（对手断线直接判负）
    // ⚠️ 海龟汤必须并进来：它的获胜**只能**靠点名猜中产生（turtle-store 的 guesses
    //    恒 >= 1），「对手断线」那个口子对它不成立。海龟汤榜的口径改成提问次数之后
    //    这条守卫仍然成立 —— 它守的是「这局是否可能真的发生过」，与榜算哪个计数器无关。
    //
    // ⚠️ bot **故意不并进来**（与下方 targetName 那条守卫同一口径；这条不对称是既定决策，
    //    别顺手统一）。实测它是**空守卫**：赢下 BO5 至少要猜中 3 小局，而每次猜中都得先经
    //    页面的 handleGuess 计数（`matchRef.current.myTotalGuesses++`），所以 bot 记录
    //    不可能出现 won=true 且 guessCount=0 —— 并进来**不会误伤任何真实存档**。
    //    留着的原因不是怕误伤，而是不想在这一模式上摆一条看起来有用、实则拦不住伪造
    //    （纯客户端上报）的校验。
    if (won && guessCount < 1 && (mode === 'single' || mode === 'turtle')) {
      return jsonResponse(res, { error: '获胜时 guessCount 至少为 1' }, 400);
    }
    // 自定义房最多 15 次 × 7 小局 = 105，多人 BO7 也可能超过 50，放宽上限
    if (guessCount > 200) {
      return jsonResponse(res, { error: 'guessCount 超出合理范围' }, 400);
    }
    // questionCount 是同量纲的另一个计数器，同样的上限；-1 是「送了但不是整数」。
    if (questionCount !== null && (questionCount < 0 || questionCount > 200)) {
      return jsonResponse(res, { error: 'questionCount 超出合理范围' }, 400);
    }

    // 单人/海龟汤：校验目标干员真实存在（防伪造空/垃圾记录）。
    // 海龟汤的谜底也是干员池里的一个名字，同样的伪造面，所以并进同一条守卫。
    //
    // ⚠️ bot **故意不并进来**（与上面那条守卫同一口径；这条不对称是既定决策，别顺手统一）。
    //
    //    ⚠️ 原文给的理由（「中途中止时 targetName 可能为空」）**在客户端不可复现**：
    //    `saveBotStats` 只在终局（`myWins`/`botWins` 到 3）调一次，那一刻的 `r.target`
    //    一定来自 `pickTarget(roster, …)` 的真名字，不存在空的情况。
    //
    //    真正的理由是**这条守卫对 bot 没有意义**：一局人机是 BO5 多个小局、每小局换一个
    //    谜底，而 targetName 只带**最后完成的那一小局**的谜底 —— 拿它去校验，对另外几局
    //    一无所知，只提供「看起来在校验」的错觉。而能伪造 targetName 的客户端本来就能
    //    伪造 guessCount（纯客户端上报，与单人/海龟汤同一信任级别），加不加这条守卫都
    //    拦不住伪造，只会给一条合法存档多一个 400 的机会。
    if ((mode === 'single' || mode === 'turtle') && (!targetName || !findCharByName(targetName))) {
      return jsonResponse(res, { error: '目标干员不存在' }, 400);
    }

    const authHeader = req.headers.authorization || '';
    let userId = null;
    // 尝试解析 JWT（可能为 null、过期、或有效）
    const decoded = authHeader.startsWith('Bearer ') ? verifyToken(authHeader.slice(7)) : null;

    if (decoded) {
      // 全面鉴权检查（与 requireAuth 一致：token_version + banned_at）
      const user = db.prepare('SELECT player_key, banned_at, token_version FROM users WHERE id = ?').get(decoded.userId);
      if (!user) {
        // 用户已被删除 → 按未认证处理
      } else if (user.banned_at) {
        return jsonResponse(res, { error: '账号已被封禁' }, 403);
      } else if ((decoded.tokenVersion || 0) !== (user.token_version || 0)) {
        return jsonResponse(res, { error: '密码已更改，请重新登录' }, 401);
      } else {
        // 认证有效 → 使用 user_id 作为一级归属
        userId = decoded.userId;
        // 确保用户有 pk（生成或使用已有的）
        if (user.player_key) {
          player_key = user.player_key;
        } else {
          // 生成新 pk 并绑定到用户（不迁移旧 pk 的游戏！避免战绩串乱）
          const newPk = generateKey();
          const updRes = db.prepare('UPDATE users SET player_key = ? WHERE id = ? AND player_key IS NULL').run(newPk, decoded.userId);
          if (updRes.changes > 0) {
            player_key = newPk;
            newPlayerKey = player_key;
          } else {
            const refreshed = db.prepare('SELECT player_key FROM users WHERE id = ?').get(decoded.userId);
            player_key = refreshed?.player_key || player_key;
          }
        }
      }
    }

    // 未认证（无 token / token 无效 / 用户已删除）：拒绝写入已注册用户的 pk（防数据伪造）
    if (!userId) {
      const pkOwner = db.prepare('SELECT id FROM users WHERE player_key = ?').get(player_key);
      if (pkOwner) {
        return jsonResponse(res, { error: '请先登录' }, 401);
      }
    }

    // 已登录用户可能在提交成功后丢失响应。仅对迁移重试比较完整存档，
    // 使用 idx_games_user_ts 限定同一用户、同一毫秒，不合并不同赛制的对局。
    if (body.source === 'guest-history' && (mode === 'multi' || mode === 'custom')) {
      if (!userId) return jsonResponse(res, { error: '请先登录' }, 401);
      const previous = db.prepare(`
        SELECT id FROM games
        WHERE user_id = ? AND timestamp = ? AND mode = ? AND target_name = ?
          AND difficulty = ? AND won = ? AND guess_count = ? AND multi_data IS ?
        LIMIT 1
      `).get(userId, timestamp, mode, targetName, difficulty, won ? 1 : 0, guessCount, multiData);
      if (previous) return jsonResponse(res, { saved: true, duplicate: true, id: previous.id });
    }

    // 防刷榜：单身份单日存档上限（配合 IP 限流兜底）
    const dayStart = new Date().toISOString().slice(0, 10);
    const todayCount = userId
      ? db.prepare('SELECT COUNT(*) AS c FROM games WHERE user_id = ? AND timestamp >= ?').get(userId, dayStart).c
      : db.prepare('SELECT COUNT(*) AS c FROM games WHERE player_key = ? AND user_id IS NULL AND timestamp >= ?').get(player_key, dayStart).c;
    if (todayCount > 300) {
      return jsonResponse(res, { error: '今日存档次数已达上限，请明天再来' }, 429);
    }

    const result = db.prepare(
      'INSERT INTO games (player_key, user_id, won, guess_count, difficulty, target_name, timestamp, mode, daily_date, multi_data, question_count, guess_log) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(player_key, userId || null, won ? 1 : 0, guessCount, difficulty, targetName, timestamp, mode, null, multiData, questionCount, guessLog);

    const extraHeaders = {};
    if (newPlayerKey) {
      extraHeaders['Set-Cookie'] = `player_key=${newPlayerKey}; SameSite=Lax; Secure; Path=/; Max-Age=94608000; HttpOnly`;
    }

    // 清除排行榜缓存（新游戏可能影响排名）
    rankings.invalidateLeaderboardCache(mode);
    const rewards = mode !== 'custom' && body.source !== 'guest-history'
      ? settlementRewards(db, userId, result.lastInsertRowid) : undefined;
    return jsonResponse(res, { saved: true, id: result.lastInsertRowid, rewards, player_key: newPlayerKey || undefined }, 200, extraHeaders);
  }

  return { handleSaveGame, ...daily, ...rankings };
}
