import { MAX_HISTORY, type HistoryRecord } from './model';

// 服务端对手名会去除 HTML 标签并截短，匹配时用相同规则。
function opponent(name: string) {
  return name.replace(/<[^>]*>/g, '').trim().slice(0, 40);
}

function sameResult(a: HistoryRecord, b: HistoryRecord) {
  if ((a.mode ?? 'single') !== (b.mode ?? 'single') || a.won !== b.won) return false;
  if ('opponentName' in a && 'opponentName' in b) {
    return opponent(a.opponentName) === opponent(b.opponentName) &&
      a.bestOf === b.bestOf && a.myScore === b.myScore && a.opponentScore === b.opponentScore;
  }
  return 'targetName' in a && 'targetName' in b && a.targetName === b.targetName &&
    a.difficulty === b.difficulty && a.guessCount === b.guessCount;
}

/**
 * 每条本地记录至多与一条服务端记录配对。相同来源的多局全部保留。
 * 新版本时间戳相同，旧版本可能相差数毫秒。仅对相同结果匹配最近一项。
 */
export function mergeHistories(local: HistoryRecord[], server: HistoryRecord[]): HistoryRecord[] {
  const pending = [...server];
  for (const record of local) {
    let closest = -1;
    let distance = 1000;
    for (let i = 0; i < pending.length; i++) {
      const delta = Math.abs(pending[i].timestamp - record.timestamp);
      if (delta >= distance || !sameResult(record, pending[i])) continue;
      closest = i;
      distance = delta;
      if (distance === 0) break;
    }
    if (closest !== -1) pending.splice(closest, 1);
  }
  return [...local, ...pending].sort((a, b) => b.timestamp - a.timestamp).slice(0, MAX_HISTORY);
}
