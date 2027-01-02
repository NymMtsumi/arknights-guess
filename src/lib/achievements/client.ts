'use client';

import { apiCall, getPlayerKey, getToken, getUser } from '../auth';
import { loadHistory } from '../stats/storage';
import type { HistoryRecord } from '../stats/model';
import {
  archiveView, createLedger, isLedger, readShowcase, recordGame, restoreFootprints, validUnlocks,
  type Archive, type Fact, type Ledger, type Mode, type Rewards, type Showcase,
} from '../../../shared/achievements.js';

export type { Archive, Fact, Rewards, Showcase };

export function historyFact(row: HistoryRecord): Fact | null {
  if (row.mode === 'custom') return null;
  if ('rounds' in row) {
    return {
      mode: 'multi', timestamp: row.timestamp, won: row.won, multiData: row,
      guessCount: row.rounds.reduce((sum, r) => sum + r.guessCount, 0),
    };
  }
  // 无题目日期的旧每日记录不能推断连续天数。
  if (row.mode === 'daily') return null;
  return { ...row, mode: 'single' };
}

interface GuestData { ledger: Ledger; selection?: Showcase }
export const GUEST_PREFIX = 'webag-achievements:guest:';

function guestData() {
  if (getToken() || getUser()) throw new Error('Session changed');
  const key = GUEST_PREFIX + (getPlayerKey() ?? '');
  // 单人开局可以没有 player_key。第一次获得游客键时，让此前的本地成就跟随。
  const unbound = key !== GUEST_PREFIX && !localStorage.getItem(key);
  const raw = localStorage.getItem(unbound ? GUEST_PREFIX : key);
  let data: GuestData;
  if (raw) {
    data = JSON.parse(raw) as GuestData;
    if (!isLedger(data?.ledger)) throw new Error('Invalid archive');
  } else {
    data = { ledger: createLedger() };
    const history = loadHistory().filter(row => !('_pendingFor' in row) && !('_migrating' in row));
    for (const row of history.sort((a, b) => a.timestamp - b.timestamp)) {
      const fact = historyFact(row);
      if (fact) recordGame(data.ledger, fact);
    }
  }
  function save() {
    localStorage.setItem(key, JSON.stringify(data));
    if (unbound && raw) localStorage.removeItem(GUEST_PREFIX);
  }
  return { data, save, fresh: !raw || unbound };
}

async function accountArchive(options: RequestInit) {
  const result = await apiCall<Archive>('/api/achievements', options);
  if (!result?.ticket?.byMode || !result.progress || !validUnlocks(result.unlocks) ||
      !readShowcase(result.unlocks, result.showcase)) throw new Error('Incomplete archive');
  return result;
}

export async function readArchive(signal?: AbortSignal): Promise<Archive> {
  if (getToken()) return accountArchive({ signal });
  const { data, save, fresh } = guestData();
  if (fresh) save();
  return archiveView(data.ledger, data.selection);
}

export function restoreGuestDaily(date: string, progress: Parameters<typeof restoreFootprints>[2]) {
  try {
    const { data, save, fresh } = guestData();
    const previous = data.ledger.lastDay;
    restoreFootprints(data.ledger, date, progress);
    if (fresh || previous !== data.ledger.lastDay) save();
  } catch { /* 游客存储不可用不影响日历。 */ }
}

export async function saveShowcase(selection: Showcase): Promise<Archive> {
  if (getToken()) return accountArchive({
    method: 'PATCH', body: JSON.stringify(selection), signal: AbortSignal.timeout(12000),
  });
  const { data, save } = guestData();
  if (!readShowcase(data.ledger.unlocks, selection)) throw new Error('Invalid selection');
  data.selection = selection;
  save();
  return archiveView(data.ledger, data.selection);
}

type Notice = { mode: Mode; rewards: Rewards; owner: string | null };
let notice: Notice | null = null;
const listeners = new Set<() => void>();
export function subscribeRewards(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
const currentOwner = () => getToken() ? 'account:' + getUser()?.userId : getPlayerKey();
export const getNotice = () => notice?.owner === currentOwner() ? notice : null;
function publish(next: Notice | null) {
  notice = next;
  for (const listener of listeners) listener();
}

// 游客先记成就，再写入最近战绩，避免首局在回填时重复计数。账号只信已落库的结算响应。
let sequence = 0;
export function beginSettlement(fact: Fact | null, silent = false) {
  const request = ++sequence;
  const token = getToken();
  const owner = currentOwner();
  publish(null);
  const finish = (result: { rewards?: Rewards }) => {
    const rewards = result.rewards;
    if (fact && !silent && request === sequence && token === getToken() && owner === currentOwner() &&
        rewards && (rewards.earned.length || rewards.gilded.length)) publish({ mode: fact.mode, rewards, owner });
  };
  if (fact && !token && !getUser()) {
    try {
      const { data, save } = guestData();
      const rewards = recordGame(data.ledger, fact);
      save();
      finish({ rewards });
    } catch { /* 存储不可用时仍可正常对局。 */ }
  }
  return finish;
}
