'use client';

import {
  HISTORY_KEY, MAX_HISTORY, STATS_KEY, VERSION_KEY, legacyRound, readCustom,
  type RawHistoryRecord, type HistoryRecord, type StatsData,
} from './model';

// 当前数据格式版本（递增此值以触发客户端迁移）
const CURRENT_DATA_VERSION = 2;

/** 检测并迁移旧版数据到当前版本 */
function migrateData(): void {
  if (typeof window === 'undefined') return;
  try {
    const storedVersion = parseInt(localStorage.getItem(VERSION_KEY) || '0', 10);
    if (storedVersion >= CURRENT_DATA_VERSION) return;


    // v0 → v1: 无版本号 → 首次标记
    // v1 → v2: 旧版 stats/history 格式兼容
    //   - 修复 stats 中某些字段可能为字符串的问题
    //   - 修复 history 中可能缺少字段的旧记录
    if (storedVersion < 2) {
      // 只要有一处迁移失败，就不推进版本号（下面统一判定）
      let migratedOk = true;

      // 迁移 stats
      try {
        const rawStats = localStorage.getItem(STATS_KEY);
        if (rawStats) {
          const stats = JSON.parse(rawStats);
          if (stats && typeof stats === 'object') {
            // 确保所有字段都是数字
            stats.totalGames = Number(stats.totalGames) || 0;
            stats.wins = Number(stats.wins) || 0;
            stats.losses = Number(stats.losses) || 0;
            stats.totalGuesses = Number(stats.totalGuesses) || 0;
            stats.bestScore = Number(stats.bestScore) || 0;
            localStorage.setItem(STATS_KEY, JSON.stringify(stats));
          }
        }
      } catch (err) {
        console.warn('[DataMigration] stats 迁移失败，保留原数据：', err);
        migratedOk = false;
      }

      // 迁移 history
      try {
        const rawHistory = localStorage.getItem(HISTORY_KEY);
        if (rawHistory) {
          const history: unknown = JSON.parse(rawHistory);
          if (Array.isArray(history)) {
            const migrated = history
              .filter((r): r is RawHistoryRecord => !!r && typeof r === 'object')
              .map((r) => {
                // ⚠️ 'custom' 也是 MultiGameRecord（见 MultiGameRecord.mode 的类型），
                //    必须与 'multi' 走同一分支。早前只判 'multi'，自定义房记录会掉进
                //    单人分支被重写成 {timestamp,won,guessCount,difficulty,targetName} ——
                //    丢 mode / custom（属性列、最大次数、回合时限、难度）/ bestOf / 比分 /
                //    rounds / player_key，且**不可逆**（本地历史没有服务端副本可复原）。
                if (r.mode === 'multi' || r.mode === 'custom') {
                  return {
                    ...r,
                    timestamp: Number(r.timestamp) || Date.now(),
                    mode: r.mode,
                    won: Boolean(r.won),
                    bestOf: Number(r.bestOf) || 0,
                    myScore: Number(r.myScore) || 0,
                    opponentScore: Number(r.opponentScore) || 0,
                    opponentName: String(r.opponentName || ''),
                    rounds: Array.isArray(r.rounds) ? r.rounds.map(legacyRound) : [],
                  };
                }
                // 认不出的形态（未来新增的 mode 等）原样保留：迁移的职责是补字段，
                // 不是把不认识的数据改坏。
                if (r.mode && r.mode !== 'single') return r;
                return {
                  ...r,
                  timestamp: Number(r.timestamp) || Date.now(),
                  won: Boolean(r.won),
                  guessCount: Number(r.guessCount) || 0,
                  difficulty: String(r.difficulty || 'hard'),
                  targetName: String(r.targetName || r.name || ''),
                };
              });
            // ⚠️ 这里**不做** slice(0, MAX_HISTORY)：迁移是「修字段」，截断是写入路径的职责
            //    （appendHistory / setHistory 每次写入都已按 MAX_HISTORY 截断）。
            //    在迁移里顺手截断的后果：老用户升级一次就永久丢掉第 80 条以外的历史。
            localStorage.setItem(HISTORY_KEY, JSON.stringify(migrated));
          }
        }
      } catch (err) {
        // 原来的空 catch 让「写坏了」和「写完了」结局相同 —— 下面那句 VERSION_KEY 照写不误，
        // 半迁移状态被标记成已完成，用户再也修不回来。
        console.warn('[DataMigration] history 迁移失败，保留原数据：', err);
        migratedOk = false;
      }

      // ⚠️ 只有全部成功才推进版本号；失败就停在旧版本，下次加载自动重试。
      if (!migratedOk) {
        console.warn(`[DataMigration] 未完成，版本号保持 v${storedVersion}`);
        return;
      }
    }

    // 标记当前版本
    localStorage.setItem(VERSION_KEY, String(CURRENT_DATA_VERSION));

  } catch (err) {
    console.warn('[DataMigration] Migration error:', err);
  }
}

// 初始化时执行迁移
if (typeof window !== 'undefined') {
  migrateData();
}

function isValidStatsData(data: unknown): data is StatsData {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return typeof d.totalGames === 'number' &&
    typeof d.wins === 'number' &&
    typeof d.losses === 'number' &&
    typeof d.totalGuesses === 'number' &&
    typeof d.bestScore === 'number';
}

export function loadStats(): StatsData {
  if (typeof window === 'undefined') return { totalGames: 0, wins: 0, losses: 0, totalGuesses: 0, bestScore: 0 };
  try {
    const stored = localStorage.getItem(STATS_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (isValidStatsData(parsed)) return parsed;
      console.warn('[Stats] Invalid stats shape in localStorage, resetting to defaults');
    }
  } catch (err) {
    console.warn('[Stats] Failed to load stats from localStorage:', err);
  }
  return { totalGames: 0, wins: 0, losses: 0, totalGuesses: 0, bestScore: 0 };
}

function isValidRecord(r: unknown): r is HistoryRecord {
  if (!r || typeof r !== 'object') return false;
  const rec = r as Record<string, unknown>;
  // MultiGameRecord check
  if (rec.mode === 'multi' || rec.mode === 'custom') {
    return typeof rec.timestamp === 'number' &&
      typeof rec.won === 'boolean' &&
      typeof rec.bestOf === 'number' &&
      typeof rec.myScore === 'number' &&
      typeof rec.opponentScore === 'number' &&
      typeof rec.opponentName === 'string' &&
      Array.isArray(rec.rounds) &&
      rec.rounds.every((rd) => {
        if (!rd || typeof rd !== 'object') return false;
        const round = rd as Record<string, unknown>;
        return typeof round.targetName === 'string' &&
          typeof round.won === 'boolean' &&
          typeof round.guessCount === 'number';
      });
  }
  if (rec.mode && rec.mode !== 'single' && rec.mode !== 'daily') return false;
  return typeof rec.timestamp === 'number' &&
    typeof rec.won === 'boolean' &&
    typeof rec.guessCount === 'number' &&
    typeof rec.difficulty === 'string' &&
    typeof rec.targetName === 'string';
}

// 读取不能覆盖新版浏览器写入的未知字段或未确认的战绩。
function rawHistory(): unknown[] {
  const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
  if (!Array.isArray(parsed)) throw new Error('Invalid history format');
  return parsed;
}

function visible(row: unknown, player: string | null): row is HistoryRecord {
  if (!isValidRecord(row)) return false;
  const meta = row as HistoryRecord & { _pendingFor?: string; _migrating?: string };
  const owner = meta._pendingFor || meta._migrating || row.player_key;
  return !owner || owner === player;
}

export function loadHistory(): HistoryRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const player = localStorage.getItem('player_key');
    return rawHistory()
      .filter((row): row is HistoryRecord => visible(row, player))
      .map(row => row.mode === 'custom' ? { ...row, custom: readCustom(row.custom) } : row);
  } catch {
    return [];
  }
}

export function saveHistory(record: HistoryRecord) {
  try {
    const player = localStorage.getItem('player_key');
    let count = 0;
    const next = [record, ...rawHistory()].filter(row => {
      if (!visible(row, player) || '_pendingFor' in row || '_migrating' in row) return true;
      return ++count <= MAX_HISTORY;
    });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    console.warn('[Stats] Unable to update local history');
  }
}
