'use client';

import { getToken, getPlayerKey } from './auth';
import { STATS_KEY, type GuessLogEntry, type Match, type CustomMatch, type HistoryRecord } from './stats/model';
import { loadStats, saveHistory } from './stats/storage';
import { saveRecordToServer } from './stats/sync';
import { confirmHistory } from './stats/migration';
import { beginSettlement, historyFact } from './achievements/client';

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

// 请求发出前先标记，关闭页面、退出或响应丢失时都只允许原账号补传。
function saveRecord(record: HistoryRecord, guessLog?: GuessLogEntry[]) {
  const announce = beginSettlement(historyFact(record));
  const account = getToken() && record.player_key;
  if (!account || record.mode === 'daily') {
    saveHistory(record);
    return;
  }
  const pending = { ...record, _pendingFor: account };
  saveHistory(pending);
  saveRecordToServer(record, guessLog).then(result => {
    if (result.saved === true) {
      announce(result);
      confirmHistory(account, [pending]);
    }
  }).catch(() => console.warn('[Stats] Save unconfirmed. Local history retained.'));
}

export function saveGameStats(won: boolean, guessCount: number, difficulty: string, targetName: string, mode: 'single' | 'daily' = 'single', guessLog?: GuessLogEntry[]) {
  recordScore(won, guessCount);
  saveRecord({
    timestamp: Date.now(),
    mode, targetName, won, guessCount, difficulty,
    player_key: getPlayerKey() ?? undefined,
  }, guessLog);
}

function recordMatch(result: Match | CustomMatch) {
  saveRecord({
    ...result,
    mode: 'custom' in result ? 'custom' : 'multi',
    timestamp: Date.now(),
    player_key: getPlayerKey() ?? undefined,
  });
}

export function saveMultiGameStats(result: Match) {
  recordScore(result.won);
  recordMatch(result);
}

// 自定义对局只进历史，不计个人总战绩。
export function saveCustomGameStats(result: CustomMatch) {
  recordMatch(result);
}
