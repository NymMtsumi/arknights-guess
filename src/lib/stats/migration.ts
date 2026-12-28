import {
  HISTORY_KEY, STATS_KEY, legacyRound, matchPayload, readCustom,
  type MultiGameRecord, type RawHistoryRecord,
} from './model';

type Send = <T>(path: string, options: RequestInit) => Promise<T>;
type Row = RawHistoryRecord & { timestamp: number };

function eligible(row: unknown, account: string, guests: readonly string[]): row is Row {
  if (!row || typeof row !== 'object') return false;
  const r = row as RawHistoryRecord;
  if (typeof r.timestamp !== 'number' || !Number.isFinite(new Date(r.timestamp).getTime())) return false;
  if (r.mode && r.mode !== 'single' && r.mode !== 'multi' && r.mode !== 'custom') return false;
  // 兼容旧版在请求中断时遗留的标记。待重试的行只允许原账号领取。
  const pending = r._pendingFor || r._migrating;
  if (pending) return pending === account;
  return r.player_key == null || r.player_key === '' ||
    (typeof r.player_key === 'string' && r.player_key !== account && guests.includes(r.player_key));
}

function toMatch(row: Row): MultiGameRecord {
  return {
    mode: row.mode === 'custom' ? 'custom' : 'multi',
    timestamp: row.timestamp,
    won: Boolean(row.won),
    bestOf: Number(row.bestOf) || 0,
    myScore: Number(row.myScore) || 0,
    opponentScore: Number(row.opponentScore) || 0,
    opponentName: String(row.opponentName || ''),
    rounds: Array.isArray(row.rounds) ? row.rounds.map(legacyRound) : [],
    custom: row.mode === 'custom' ? readCustom(row.custom) : undefined,
  };
}

async function upload(rows: Row[], account: string, send: Send, confirmed: Set<Row>) {
  const singles = rows.filter(row => !row.mode || row.mode === 'single');
  for (let start = 0; start < singles.length; start += 500) {
    const batch = singles.slice(start, start + 500);
    const games = batch.map(row => ({
      mode: 'single',
      timestamp: new Date(row.timestamp).toISOString(),
      targetName: String(row.targetName || ''),
      won: Boolean(row.won),
      guessCount: Number(row.guessCount) || 0,
      difficulty: String(row.difficulty || 'hard'),
    }));
    const { results, synced } = await send<{ results?: unknown; synced?: number }>('/api/sync', {
      method: 'POST', body: JSON.stringify({ player_key: account, games }),
    });
    batch.forEach((row, i) => {
      if (Array.isArray(results) ? ['new', 'dup'].includes(results[i]) : synced === batch.length) {
        confirmed.add(row);
      }
    });
  }

  for (const row of rows) {
    if (row.mode !== 'multi' && row.mode !== 'custom') continue;
    try {
      const response = await send<{ saved?: boolean }>('/api/save-game', {
        method: 'POST',
        body: JSON.stringify({ ...matchPayload(toMatch(row), account), source: 'guest-history' }),
      });
      if (response.saved) confirmed.add(row);
    } catch {
      // 保留该行，其他对局可继续同步。
    }
  }
}

const pendingAccounts = new Set<string>();

export async function migrateGuestHistory(account: string, guests: readonly string[], send: Send) {
  if (!account || typeof window === 'undefined' || pendingAccounts.has(account)) return;
  pendingAccounts.add(account);
  try {
    const history: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
    if (!Array.isArray(history)) return;
    const rows: Row[] = [];
    const marked = history.map((raw: unknown) => {
      if (!eligible(raw, account, guests)) return raw;
      const row: Row = { ...raw, _pendingFor: account };
      delete row._migrating;
      rows.push(row);
      return row;
    });
    if (!rows.length) return;
    localStorage.setItem(HISTORY_KEY, JSON.stringify(marked));

    const confirmed = new Set<Row>();
    try {
      await upload(rows, account, send, confirmed);
    } finally {
      // 不用数组下标或裸时间戳回填。同步期间其他标签页可能增加、删除或重排记录。
      if (confirmed.size) {
        const accepted = new Map<string, number>();
        for (const row of confirmed) {
          const key = JSON.stringify(row);
          accepted.set(key, (accepted.get(key) ?? 0) + 1);
        }
        const latest: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
        if (Array.isArray(latest)) {
          const updated = latest.map(row => {
            if (row?._pendingFor !== account) return row;
            const key = JSON.stringify(row);
            const count = accepted.get(key) ?? 0;
            if (!count) return row;
            accepted.set(key, count - 1);
            const saved = { ...row, player_key: account };
            delete saved._pendingFor;
            return saved;
          });
          localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
        }
      }
    }
  } catch {
    console.warn('[Auth] History sync incomplete. Local records retained.');
  } finally {
    pendingAccounts.delete(account);
  }
}

export function forgetSyncedHistory(account: string | null) {
  try {
    const records: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
    if (!Array.isArray(records)) return;
    const retained = records.filter(row => row?._pendingFor || row?._migrating || !account || row?.player_key !== account);
    if (retained.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(retained));
    else localStorage.removeItem(HISTORY_KEY);
  } catch { /* 不覆盖无法解析的旧数据。 */ }
  try { localStorage.removeItem(STATS_KEY); } catch { /* storage unavailable */ }
}
