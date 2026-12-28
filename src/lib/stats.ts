'use client';

import { getToken, getPlayerKey } from './auth';
import { STATS_KEY, type GuessLogEntry, type Match, type CustomMatch, type MultiGameRecord } from './stats/model';
import { loadStats, saveHistory } from './stats/storage';
import { saveGameToServer, saveMatchToServer } from './stats/sync';

export type { StatsData, HistoryRecord, GameRecord, MultiGameRecord, MultiRoundResult, GuessLogEntry } from './stats/model';
export { STATS_KEY, HISTORY_KEY } from './stats/model';
export { loadStats, loadHistory } from './stats/storage';
export { mergeHistories } from './stats/merge';
export { saveTurtleStats, saveBotStats, fetchHistoryFromServer } from './stats/sync';

function recordScore(won: boolean, guessCount?: number) {
  const stats = loadStats();
  stats.totalGames++;
  if (won) {
    stats.wins++;
    if (guessCount !== undefined) {
      stats.totalGuesses += guessCount;
      if (stats.bestScore === 0 || guessCount < stats.bestScore) stats.bestScore = guessCount;
    }
  } else {
    stats.losses++;
  }
  try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); }
  catch { console.warn('[Stats] Unable to update local stats'); }
}

export function saveGameStats(won: boolean, guessCount: number, difficulty: string, targetName: string, mode: 'single' | 'daily' | 'multi' = 'single', guessLog?: GuessLogEntry[]) {
  recordScore(won, guessCount);
  // 取一次时钟，本地副本与服务端副本共用 —— 见 saveGameToServer 的参数说明
  const now = Date.now();

  saveHistory({
    timestamp: now,
    targetName,
    won,
    guessCount,
    difficulty,
    player_key: getPlayerKey() || undefined,
  });

  // 仅登录用户同步到服务器（游客纯本地存储）
  // 每日模式单独提交，不在此处重复写入
  if (mode !== 'daily' && getToken()) {
    saveGameToServer(won, guessCount, difficulty, targetName, now, guessLog).catch(() => {});
  }
}

function recordMatch(result: Match | CustomMatch) {
  const record: MultiGameRecord = {
    ...result,
    mode: 'custom' in result ? 'custom' : 'multi',
    timestamp: Date.now(),
    player_key: getPlayerKey() ?? undefined,
  };
  saveHistory(record);
  if (getToken()) {
    saveMatchToServer(record).catch(() => console.warn('[Stats] Unable to sync match'));
  }
}

export function saveMultiGameStats(result: Match) {
  recordScore(result.won);
  recordMatch(result);
}

// 自定义对局只进历史，不计个人总战绩。
export function saveCustomGameStats(result: CustomMatch) {
  recordMatch(result);
}
