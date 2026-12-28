export interface StatsData {
  totalGames: number;
  wins: number;
  losses: number;
  totalGuesses: number;
  bestScore: number;
}

export interface GameRecord {
  mode?: 'single' | 'daily';
  timestamp: number;
  targetName: string;
  won: boolean;
  guessCount: number;
  difficulty: string;
  player_key?: string; // 游戏时的 pk，用于迁移过滤，防止数据串乱
}

export interface MultiRoundResult {
  targetName: string;
  won: boolean;        // 该小局是否获胜
  guessCount: number;
}

export interface MultiGameRecord {
  timestamp: number;
  mode: 'multi' | 'custom';
  won: boolean;         // 整场比赛是否获胜
  bestOf: number;
  myScore: number;
  opponentScore: number;
  opponentName: string;
  rounds: MultiRoundResult[];
  custom?: { attributes: string[]; maxGuesses: number; roundTime: number; difficulty: string }; // 自定义房配置
  player_key?: string; // 游戏时的 pk，用于迁移过滤，防止数据串乱
}

export type HistoryRecord = GameRecord | MultiGameRecord;

export function readCustom(value: unknown): MultiGameRecord['custom'] {
  if (!value || typeof value !== 'object') return undefined;
  const cfg = value as Record<string, unknown>;
  return {
    attributes: Array.isArray(cfg.attributes) ? cfg.attributes.filter((a): a is string => typeof a === 'string') : [],
    maxGuesses: Number(cfg.maxGuesses) || 8,
    roundTime: Number(cfg.roundTime) || 120_000,
    difficulty: typeof cfg.difficulty === 'string' ? cfg.difficulty : 'hard',
  };
}

/**
 * 本地历史里「形状未知」的旧记录 —— 迁移 / 服务端回包共用的兜底形状。
 *
 * 这些数据来自 localStorage 或 JSON 响应：可能是旧版字段、缺字段、甚至字段类型不对
 * （例如 timestamp 是字符串）。所以这里**只按字段名读**，逐字段用
 * Number/String/Boolean 归一，不假设它已经满足 `GameRecord` / `MultiGameRecord`。
 * 用它在迁移代码里替代 `any`，让 `no-explicit-any` 不再报错，同时保持「不认识的字段原样保留」。
 */
export type RawHistoryRecord = Record<string, unknown>;

/** 从「形状未知」的旧小局记录里安全取出三个已知字段（迁移补字段用） */
export function legacyRound(rd: unknown): MultiRoundResult {
  const rec = (rd && typeof rd === 'object' ? rd : {}) as RawHistoryRecord;
  return {
    targetName: String(rec.targetName || ''),
    won: Boolean(rec.won),
    guessCount: Number(rec.guessCount) || 0,
  };
}

export const STATS_KEY = 'arknights-guess-stats';
export const HISTORY_KEY = 'arknights-guess-history';
export const VERSION_KEY = 'arknights-guess-data-version';
export const MAX_HISTORY = 80;

/**
 * 一步猜测的采样记录（2026-10-18 加时间维度）。
 *
 * - `id`：干员 id（服务端用干员表白名单校验）
 * - `t` ：**该步相对本小局开始**的毫秒数（不是相对上一步）——
 *         这样既能算「玩家每步给多久」（相邻差），也能算「开局到首猜的思考时间」（t 本身）。
 *         每小局从 0 重新开始，所以 `r` 必须一起存，否则跨小局拼不出时间轴。
 * - `r` ：小局序号（0 起；单人/每日恒为 0，人机 BO5 是 0/1/2…）
 *
 * ⚠️ 为什么不用「相对上一步的间隔」：间隔在小局边界会混入「玩家休息了多久」
 *    （局间现在是玩家手动开始，可能是几分钟），那会把节奏统计带偏。
 */
export interface GuessLogEntry { id: string; t: number; r: number }

export type Match = Omit<MultiGameRecord, 'timestamp' | 'mode' | 'player_key' | 'custom'>;
export type CustomMatch = Match & { custom: NonNullable<MultiGameRecord['custom']> };

/** 直接存档和游客迁移使用同一份字段白名单。 */
export function matchPayload(record: MultiGameRecord, playerKey: string | null) {
  const { timestamp, won, mode, bestOf, myScore, opponentScore, opponentName, rounds, custom } = record;
  return {
    player_key: playerKey, won, mode,
    timestamp: new Date(timestamp).toISOString(),
    guessCount: rounds.reduce((sum, round) => sum + round.guessCount, 0),
    difficulty: mode === 'custom' ? custom?.difficulty ?? 'hard' : 'multi',
    targetName: opponentName,
    multiData: {
      bestOf, myScore, opponentScore, opponentName, rounds,
      ...(mode === 'custom' && custom ? {
        attributes: custom.attributes, maxGuesses: custom.maxGuesses,
        roundTime: custom.roundTime, difficulty: custom.difficulty,
      } : {}),
    },
  };
}
