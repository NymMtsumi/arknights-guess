'use client';

import { getToken, getPlayerKey, apiCall } from '../auth';
import {
  legacyRound, matchPayload, readCustom, MAX_HISTORY, type GuessLogEntry, type RawHistoryRecord,
  type MultiGameRecord, type HistoryRecord,
} from './model';

/**
 * @param ts 与本地历史记录共用的同一个时间戳（毫秒）。省略时自取当前时间。
 *   本地副本和本请求代表同一局，时间戳必须是同一个值 —— 各读一次时钟会让
 *   两端差出几毫秒，mergeHistories 就无法把它们认成同一条（见 dedupKey 注释）。
 * @param guessLog 本局的**猜测序列 + 每步耗时**（见 `GuessLogEntry`）。可省略 ——
 *   服务端 `/api/save-game` 会做白名单校验后写进 `games.guess_log`；
 *   省略时该列保持 NULL（=「这局没采到序列」，训练时要显式排除）。
 */
export async function saveGameToServer(won: boolean, guessCount: number, difficulty: string, targetName: string, ts?: number, guessLog?: GuessLogEntry[]): Promise<void> {
  if (typeof window === 'undefined') return;

  try {
    const playerKey = getPlayerKey();

    // 发送 ISO 字符串格式的时间戳（服务端期望字符串）
    await apiCall('/api/save-game', {
      method: 'POST',
      body: JSON.stringify({
        player_key: playerKey,
        won,
        guessCount,
        difficulty,
        targetName,
        mode: 'single',
        timestamp: new Date(ts ?? Date.now()).toISOString(),
        // 空数组也发（语义上「这局没记到序列」）；服务端会把空数组当成 NULL
        guesses: Array.isArray(guessLog) ? guessLog : [],
      }),
    });

  } catch (err) {
    console.warn('[Stats] Failed to save game to server:', err);
  }
}

export async function saveMatchToServer(record: MultiGameRecord) {
  await apiCall('/api/save-game', {
    method: 'POST',
    body: JSON.stringify(matchPayload(record, record.player_key ?? null)),
  });
}

/**
 * 海龟汤存档：**只提交服务端**，供专属榜聚合（`/api/leaderboard?mode=turtle`）。
 *
 * 为什么既不写本地历史、也不碰本地聚合：
 *   1. **不调 `loadStats()`** —— `totalGames/wins/losses/bestScore` 是经典口径，
 *      而 `bestScore` 更是服务端 `MIN(guess_count)` 的**全模式**口径。海龟汤的
 *      guessCount 虽与经典单人同量纲（都是「点名猜了几次」，不含提问），但混进
 *      那个 MIN 里会把经典的最好成绩顶掉 —— 那是**改变既有行为**，不做。
 *   2. **不写本地历史** —— 本地历史喂的是统计页那张表的「模式」列，它只有
 *      经典/多人/自建三种徽标；海龟汤的 mode 落到它不认识的分支，会顶着一个
 *      「困难」徽标冒充经典对局，而且统计页会把合并结果**写回 localStorage**，
 *      错标一旦落盘就长期存在。用户决策是「海龟汤只进专属榜」，所以它只进榜。
 *      同理服务端 `/api/history` 也排除了 turtle（见 server/routes/user.js）。
 *
 * 未登录不提交：服务端排行榜 `INNER JOIN users`，游客的行 user_id 为 NULL，
 * 本来就上不了榜（与经典单人一致）。
 *
 * 没有 `ts` 参数 —— 那个参数是为了让本地副本与服务端副本的时间戳一致、
 * 好让 mergeHistories 认成同一条。这里没有本地副本，不需要。
 *
 * ⚠️ **两个计数器都送，含义不同，别合并**：
 *   - `questionCount`（提问次数）→ 落 `games.question_count`，**海龟汤榜的
 *     「平均猜测」用的就是它**。这个模式里探测成本几乎全在提问上，点名只是收尾；
 *     拿点名次数衡量会常年停在 0~1，两个玩家之间没有区分度（线上实测 0.75 / 1.00）。
 *   - `guessCount`（点名次数）→ 落 `games.guess_count`，保持它在**所有模式**里
 *     的同一个含义。服务端还有两条依赖它：`won && guessCount < 1` 的守卫
 *     （获胜只能来自点名猜中），以及 /api/me 的 `MIN(guess_count)` 最好成绩口径。
 *
 * @param questionCount 提问次数，不含点名。
 * @param guessCount 点名猜测次数，不含提问。
 */
export function saveTurtleStats(
  won: boolean, questionCount: number, guessCount: number, difficulty: string, targetName: string,
): void {
  if (typeof window === 'undefined') return;
  if (!getToken()) return;
  apiCall('/api/save-game', {
    method: 'POST',
    body: JSON.stringify({
      player_key: getPlayerKey(),
      won,
      questionCount,
      guessCount,
      difficulty,
      targetName,
      mode: 'turtle',
      timestamp: new Date().toISOString(),
    }),
  }).catch((err) => { console.warn('[Stats] Failed to save turtle game to server:', err); });
}

/**
 * 人机对战存档：**只提交服务端**，供专属榜聚合（`/api/leaderboard?mode=bot`）。
 *
 * 形状与 `saveTurtleStats` 逐条对应，理由也相同（用户决策：人机对局不计个人总战绩、
 * 只进人机专属榜），这里只重复两条最容易踩的：
 *   1. **不调 `loadStats()`** —— `totalGames/wins/losses/bestScore` 是经典口径，
 *      而 `bestScore` 更是服务端 `MIN(guess_count)` 的**全模式**口径。人机对局
 *      「赢」比经典单人容易得多，混进去会把经典的最好成绩顶掉 —— 那是改变既有行为。
 *   2. **不写本地历史** —— 统计页那张表的「模式」列只认经典/多人/自建三种徽标，
 *      人机的 mode 落到它不认识的分支会顶着「困难」徽标冒充经典对局，而且统计页会把
 *      合并结果**写回 localStorage**，错标一旦落盘就长期存在。
 *
 * ⚠️ `difficulty` 传的是**人机档位**（easy/medium/hard = 低/中/高级人机），
 *    不是题库难度 —— 人机模式的题库恒定是全量。之所以复用 Difficulty 的三值，
 *    就是为了让 `/api/leaderboard` 的难度过滤零改动地工作（见 src/lib/bot-engine.ts）。
 *
 * ⚠️ `targetName` 传**最后一小局**的谜底，仅作存档可读性用。它**不参与服务端校验**：
 *    `routes/game.js` 的「目标干员不存在」守卫覆盖 **single 与 turtle，故意不含 bot**
 *    —— 单人/海龟汤都是一局一个谜底，而这里是多小局比赛，拿哪一局的谜底去校验都是错的。
 *    （**注意**：原先这里写着「中途中止时它可能为空」，那句**不可复现** —— 本函数只在终局
 *    调一次，那时的谜底一定来自 `pickTarget(roster, …)`。真正的理由是上面这条。
 *    完整理由见 `server/routes/game.js` 里同一段注释。）榜也不读这个字段。
 *
 * @param guessCount 本场**全部小局**玩家猜测次数之和（不是平均值）——
 *   场次恒为 bestOf，所以总量在玩家之间可比。
 * @param guessLog 本场**玩家**的猜测序列 + 每步耗时（见 GuessLogEntry）。
 *   与人机自己的猜测无关 —— 我们要采的是「人类怎么选点」，不是人机怎么选点。
 *   服务端只做白名单校验后落 `games.guess_log`，不进任何榜单。
 */
export function saveBotStats(
  won: boolean, guessCount: number, difficulty: string, targetName: string, guessLog?: GuessLogEntry[],
): void {
  if (typeof window === 'undefined') return;
  if (!getToken()) return;
  apiCall('/api/save-game', {
    method: 'POST',
    body: JSON.stringify({
      player_key: getPlayerKey(),
      won,
      guessCount,
      difficulty,
      targetName,
      mode: 'bot',
      timestamp: new Date().toISOString(),
      guesses: Array.isArray(guessLog) ? guessLog : [],
    }),
  }).catch((err) => { console.warn('[Stats] Failed to save bot game to server:', err); });
}

/** 从服务器获取游戏历史 */
export async function fetchHistoryFromServer(limit = MAX_HISTORY, signal?: AbortSignal): Promise<HistoryRecord[]> {
  if (typeof window === 'undefined') return [];
  try {
    const token = getToken();
    if (!token) return [];

    // 服务端回包的形状见 server 的 /api/history：这里按「字段可能缺失」处理，
    // 用 RawHistoryRecord 收窄而不是 `any`（见文件头 no-explicit-any 的清理说明）。
    const data = await apiCall<{ history?: unknown }>(`/api/history?limit=${limit}`, { method: 'GET', signal });
    if (Array.isArray(data.history)) {
      return data.history.map((raw): HistoryRecord => {
        const r = (raw && typeof raw === 'object' ? raw : {}) as RawHistoryRecord;
        const ts = typeof r.timestamp === 'string' ? new Date(r.timestamp).getTime() : (Number(r.timestamp) || 0);
        if (r.mode === 'multi' || r.mode === 'custom') {
          return {
            timestamp: ts,
            mode: r.mode,
            won: Boolean(r.won),
            bestOf: Number(r.bestOf) || 0,
            myScore: Number(r.myScore) || 0,
            opponentScore: Number(r.opponentScore) || 0,
            opponentName: String(r.opponentName || r.targetName || ''),
            rounds: Array.isArray(r.rounds) ? r.rounds.map(legacyRound) : [],
            ...(r.mode === 'custom' && r.custom
              ? { custom: readCustom(r.custom) }
              : {}),
          };
        }
        return {
          timestamp: ts,
          mode: r.mode === 'daily' ? 'daily' : 'single',
          targetName: String(r.targetName || ''),
          won: Boolean(r.won),
          guessCount: Number(r.guessCount) || 0,
          difficulty: String(r.difficulty || 'hard'),
        };
      });
    }
    return [];
  } catch (err) {
    if (!signal?.aborted) console.warn('[Stats] Failed to fetch history from server:', err);
    return [];
  }
}
