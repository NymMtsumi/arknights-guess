import { create } from 'zustand';
import type { Character, GuessResult, GuessComparisons } from '@/types/character';
import { findCharacterByName } from '@/lib/game-engine';
import charactersData from '@/data/characters.json';
import { apiCall, getPlayerKey, getToken, AuthError } from '@/lib/auth';
import { DAILY_MAX_GUESSES } from '../../shared/game-rules.js';
import { beginSettlement, restoreGuestDaily, type Rewards } from '@/lib/achievements/client';

const characters = charactersData as Character[];
export type DailyMark = 'won' | 'lost' | 'skipped' | null;
export interface DailyProgress {
  streak: number;
  week: DailyMark[];
}

export interface DailyResult {
  timestamp?: string;
  won: boolean;
  guessCount: number;
  targetName?: string;
  grid?: string[];
}

interface DailyStatusResponse {
  player_key?: string;
  date: string;
  serverNow?: number;
  played: boolean;
  voided?: boolean;
  result?: DailyResult;
  progress?: DailyProgress;
  inProgress?: boolean;
  history?: Array<{ name: string; comparisons: Record<string, string> }>;
  remainingGuesses?: number;
}

interface DailyGuessResponse {
  rewards?: Rewards;
  player_key?: string;
  comparisons?: Record<string, string>;
  won: boolean;
  lost?: boolean;
  target?: { name: string };
  guessCount: number;
  grid?: string[];
  progress?: DailyProgress;
  remainingGuesses?: number;
}

function toGuessComparisons(raw: Record<string, string>): GuessComparisons {
  const valid = ['correct', 'close', 'wrong'];
  const s = (v: string) => valid.includes(v) ? v as 'correct' | 'close' | 'wrong' : 'wrong';
  return {
    class: s(raw.class || 'wrong'),
    subclass: s(raw.subclass || 'wrong'),
    faction: s(raw.faction || 'wrong'),
    rarity: s(raw.rarity || 'wrong'),
    race: s(raw.race || 'wrong'),
    gender: s(raw.gender || 'wrong'),
    releaseYear: s(raw.releaseYear || 'wrong'),
    tags: s(raw.tags || 'wrong'),
    position: s(raw.position || 'wrong'),
  };
}

interface DailyState {
  status: 'loading' | 'playing' | 'completed' | 'voided' | 'error' | 'expired';
  dailyDate: string;
  resetAt: number;
  guesses: GuessResult[];
  remainingGuesses: number;
  result?: DailyResult;
  progress?: DailyProgress;
  pending: boolean;
  error?: string;
  initDaily: () => Promise<void>;
  clearDaily: () => void;
  submitGuess: (character: Character | null) => Promise<void>;
}

const initial = {
  status: 'loading' as const, dailyDate: '', resetAt: 0, guesses: [],
  remainingGuesses: DAILY_MAX_GUESSES, result: undefined, progress: undefined,
  pending: false, error: undefined,
};

function fetchDailyStatus(key: string | null) {
  return apiCall<DailyStatusResponse>('/api/daily/status', {
    cache: 'no-store',
    headers: key ? { 'X-Player-Key': key } : {},
    signal: AbortSignal.timeout(15_000),
  });
}

export const useDailyStore = create<DailyState>((set, get) => {
  // 重载、切换账号和离开页面后，旧请求不得再覆盖新棋盘或写入旧游客键。
  let generation = 0;
  let owner: string | null = null;
  let guest: string | null = null;

  function sameOwner() {
    return owner === getToken() && (!!owner || guest === getPlayerKey());
  }

  function clearDaily() {
    generation++;
    owner = null;
    guest = null;
    set(initial);
  }

  async function initDaily() {
    clearDaily();
    const request = generation;
    owner = getToken();
    // 两个新标签同时进入时，后到的标签在锁内重新读取先到者保存的身份。
    async function load() {
      if (request !== generation || owner !== getToken()) return;
      guest = owner ? null : getPlayerKey();
      const status = await fetchDailyStatus(guest);
      if (request !== generation || !sameOwner()) return;
      if (owner || guest || !status?.player_key) return status;
      try { localStorage.setItem('player_key', status.player_key); } catch { /* 再验证 Cookie */ }
      guest = getPlayerKey();
      if (guest) return status;

      // 禁用本地存储时，确认浏览器能带回 HttpOnly Cookie，否则不开一局无法恢复的游戏。
      const retry = await fetchDailyStatus(null);
      return retry?.player_key ? 'daily.storageRequired' as const : retry;
    }

    try {
      const data = !owner && !getPlayerKey() && navigator.locks
        ? await navigator.locks.request('webag-daily-guest', load)
        : await load();
      if (request !== generation) return;
      if (!sameOwner()) return void initDaily();
      if (data === 'daily.storageRequired') return set({ status: 'error', error: data });
      if (!data || typeof data.played !== 'boolean' || !Number.isFinite(Date.parse(data.date)) ||
          (data.played && !data.result)) {
        set({ status: 'error', error: 'daily.loadFailed' });
        return;
      }
      const now = Date.now();
      if (!owner && data.progress) restoreGuestDaily(data.date, data.progress);
      if (data.played && data.result) {
        const { timestamp, won, guessCount } = data.result;
        beginSettlement(timestamp ? {
          mode: 'daily', dailyDate: data.date, won, guessCount, timestamp: Date.parse(timestamp),
        } : null, true);
      }
      const history = data.inProgress && Array.isArray(data.history) ? data.history : [];
      const guesses: GuessResult[] = history.flatMap((h, i) => {
        const character = typeof h?.name === 'string' && findCharacterByName(characters, h.name);
        if (!character) return [];
        return [{ character, comparisons: toGuessComparisons(h.comparisons || {}), timestamp: now - history.length + i }];
      });
      set({
        dailyDate: data.date,
        // 以服务端 UTC 零点为准，容忍设备时间不准。
        resetAt: Date.parse(data.date) + 86_400_000 + (now - (data.serverNow ?? now)),
        status: data.played ? 'completed' : data.voided ? 'voided' : 'playing',
        result: data.result,
        progress: data.progress,
        guesses,
        remainingGuesses: data.remainingGuesses ?? DAILY_MAX_GUESSES,
      });
    } catch (err) {
      if (request === generation) {
        set({ status: 'error', error: err instanceof AuthError ? 'profile.sessionExpired' : 'daily.loadFailed' });
      }
    }
  }

  // null 表示已经确认放弃。服务端未确认时，保留当前棋盘，允许重新同步。
  async function submitGuess(character: Character | null) {
    const state = get();
    if (state.status !== 'playing' || state.pending) return;
    if (!sameOwner()) return initDaily();
    if (Date.now() >= state.resetAt) return set({ status: 'expired' });
    if (character && state.guesses.some(g => g.character.id === character.id)) {
      return set({ error: 'daily.duplicate' });
    }
    const request = generation;
    set({ pending: true, error: undefined });
    try {
      const data = await apiCall<DailyGuessResponse>('/api/daily/guess', {
        method: 'POST',
        body: JSON.stringify({
          ...(character ? { name: character.name } : { giveUp: true }),
          player_key: guest || '', date: state.dailyDate,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (request !== generation) return;
      if (!sameOwner()) return initDaily();
      // 独立发布窗口内，旧服务可能直到首次提交才签发游客标识。
      if (!owner && !guest && typeof data.player_key === 'string' && data.player_key) {
        try { localStorage.setItem('player_key', data.player_key); } catch { /* HttpOnly cookie fallback */ }
        guest = getPlayerKey();
      }
      const done = data.won || data.lost;
      if (typeof data.won !== 'boolean' || !Number.isInteger(data.guessCount) ||
          (!done && (!character || !data.comparisons))) {
        set({ error: 'daily.unconfirmed' });
        return;
      }
      const guesses = character ? [...state.guesses, {
        character, comparisons: toGuessComparisons(data.comparisons || {}), timestamp: Date.now(),
      }] : state.guesses;
      if (done) {
        beginSettlement({
          mode: 'daily', dailyDate: state.dailyDate, timestamp: Date.now(),
          won: data.won, guessCount: data.guessCount,
        })(data);
        set({
          status: 'completed', guesses, remainingGuesses: 0, progress: data.progress,
          result: { won: data.won, guessCount: data.guessCount, targetName: data.target?.name, grid: data.grid },
        });
      } else if (data.guessCount !== guesses.length) {
        // 同一身份在另一个标签页提交过，重新读取完整棋盘。
        return initDaily();
      } else {
        set({ guesses, remainingGuesses: data.remainingGuesses ?? state.remainingGuesses - 1 });
      }
    } catch (err) {
      if (request !== generation) return;
      const failure = err as { status?: number; data?: { voided?: boolean; expiredDate?: boolean } };
      if (failure?.status === 409) {
        if (failure.data?.expiredDate) set({ status: 'expired' });
        else if (failure.data?.voided) set({ status: 'voided' });
        else return initDaily(); // 另一标签页已完成，直接读取权威结算。
      } else if (err instanceof AuthError) {
        set({ error: 'profile.sessionExpired' });
      } else {
        set({ error: failure?.status === 429 ? 'daily.slowDown' : 'daily.unconfirmed' });
      }
    } finally {
      if (request === generation) set({ pending: false });
    }
  }

  return { ...initial, initDaily, clearDaily, submitGuess };
});
