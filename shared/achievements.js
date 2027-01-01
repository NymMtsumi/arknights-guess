// 账号和游客共用同一份规则。按结算顺序折叠，展示时只导出进度和无谜底的凭证。
// 调整计数口径时递增版本，让账号下次访问时按原始战绩重建。
export const LEDGER_VERSION = 1;
export const BADGES = /** @type {const} */ ([
  { id: 'first', group: 'single', tier: 1, goal: 1 },
  { id: 'third', group: 'single', tier: 2, goal: 1 },
  { id: 'last', group: 'single', tier: 2, goal: 1 },
  { id: 'bullseye', group: 'single', tier: 4, goal: 1 },
  { id: 'expert', group: 'single', tier: 2, goal: 1 },
  { id: 'precise', group: 'single', tier: 4, goal: 5 },
  { id: 'run', group: 'single', tier: 3, goal: 3, gild: 'run', gildGoal: 7 },
  { id: 'roster', group: 'single', tier: 3, goal: 12, gild: 'roster', gildGoal: 50 },
  { id: 'istina', group: 'single', tier: 5, goal: 1, hidden: true },
  { id: 'today', group: 'daily', tier: 1, goal: 1 },
  { id: 'dawn', group: 'daily', tier: 2, goal: 1 },
  { id: 'week', group: 'daily', tier: 3, goal: 7, gild: 'dailyRun', gildGoal: 7 },
  { id: 'month', group: 'daily', tier: 4, goal: 30, gild: 'dailyRun', gildGoal: 30 },
  { id: 'early', group: 'daily', tier: 3, goal: 1 },
  { id: 'sunset', group: 'daily', tier: 3, goal: 1 },
  { id: 'orbit', group: 'daily', tier: 4, goal: 3 },
  { id: 'question', group: 'turtle', tier: 1, goal: 1 },
  { id: 'brief', group: 'turtle', tier: 3, goal: 1, gild: 'terse', gildGoal: 1 },
  { id: 'verdict', group: 'turtle', tier: 2, goal: 1 },
  { id: 'silent', group: 'turtle', tier: 5, goal: 1, hidden: true },
  { id: 'analyst', group: 'turtle', tier: 4, goal: 10 },
  { id: 'circuit', group: 'bot', tier: 1, goal: 1 },
  { id: 'gear', group: 'bot', tier: 2, goal: 1 },
  { id: 'override', group: 'bot', tier: 3, goal: 1 },
  { id: 'nightmare', group: 'bot', tier: 4, goal: 1 },
  { id: 'spectrum', group: 'bot', tier: 4, goal: 4 },
  { id: 'duel', group: 'multi', tier: 1, goal: 1 },
  { id: 'victor', group: 'multi', tier: 2, goal: 1 },
  { id: 'sweep', group: 'multi', tier: 3, goal: 1 },
  { id: 'reverse', group: 'multi', tier: 4, goal: 1 },
  { id: 'arena', group: 'multi', tier: 4, goal: 10 },
  { id: 'notes', group: 'journey', tier: 2, goal: 10 },
  { id: 'volume', group: 'journey', tier: 4, goal: 100 },
  { id: 'paths', group: 'journey', tier: 3, goal: 3, gild: 'paths', gildGoal: 5 },
  { id: 'trio', group: 'journey', tier: 3, goal: 3 },
  { id: 'again', group: 'journey', tier: 5, goal: 1, hidden: true },
]);

/** @typedef {typeof BADGES[number]} Badge */
/** @typedef {Badge['id']} BadgeId */
/** @typedef {Exclude<Badge['group'], 'journey'>} Mode */
/** @typedef {{ mode: Mode, timestamp: number, won: boolean, guessCount: number, difficulty?: string, targetName?: string, dailyDate?: string, questionCount?: number | null, multiData?: {bestOf: number, myScore: number, opponentScore: number, rounds?: {won: boolean, guessCount: number}[]} }} Fact */
/** @typedef {{ mode: Mode, at: number, won?: boolean, guesses?: number, day?: string, questions?: number, score?: [number, number], difficulty?: string }} Proof */
/** @typedef {Partial<Record<BadgeId, {earned: Proof, gilded?: Proof}>>} Unlocks */
/** @typedef {{ title: BadgeId | null, pins: BadgeId[] }} Showcase */
/** @typedef {{ earned: BadgeId[], gilded: BadgeId[] }} Rewards */
/** @typedef {{ version: number, lastAt: number, counts: Record<string,number>, unlocks: Unlocks, names: string[], lastDay: number }} Ledger */
/** @typedef {{ byMode: {single: number, multi: number, daily: number}, wins: number, registered: string | null }} Ticket */
/** @typedef {{ ticket: Ticket, showcase: Showcase, unlocks: Unlocks, progress: Record<string,number> }} Archive */

/** @returns {Ledger} */
export function createLedger() {
  return { version: LEDGER_VERSION, lastAt: 0, counts: {}, unlocks: {}, names: [], lastDay: 0 };
}

const CLASSIC_LEVELS = ['easy', 'medium', 'hard'];
const BOT_LEVELS = [...CLASSIC_LEVELS, 'nightmare'];
const MODES = ['single', 'daily', 'turtle', 'bot', 'multi'];
const DAY = 86400000;

// 账号缓存损坏可以重建。游客存档可能是唯一副本，读取失败时保留原值。
export function isLedger(state) {
  return state?.version === LEDGER_VERSION && Number.isSafeInteger(state.lastAt) &&
    Number.isSafeInteger(state.lastDay) && Array.isArray(state.names) &&
    state.counts && typeof state.counts === 'object' && !Array.isArray(state.counts) &&
    Object.values(state.counts).every(n => Number.isSafeInteger(n) && n >= 0) &&
    validUnlocks(state.unlocks);
}

export function validUnlocks(unlocks) {
  const valid = proof => MODES.includes(proof?.mode) && Number.isSafeInteger(proof.at) &&
    proof.at > 0 && proof.at <= 8640000000000000 && (!proof.score || Array.isArray(proof.score));
  return !!unlocks && typeof unlocks === 'object' && !Array.isArray(unlocks) &&
    Object.entries(unlocks).every(([id, entry]) => BADGES.some(b => b.id === id) &&
      valid(entry?.earned) && (!entry.gilded || valid(entry.gilded)));
}

function dayStart(date) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 0;
  const day = Date.parse(date);
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === date ? day : 0;
}

function dailyEntry(state, proof) {
  const day = dayStart(proof.day);
  if (day <= state.lastDay) return false;
  const c = state.counts;
  if (day !== state.lastDay + DAY) c.daysInRow = c.dailyWinsInRow = 0;
  state.lastDay = day;
  c.today = c.week = c.month = (c.month || 0) + 1;
  c.daysInRow = (c.daysInRow || 0) + 1;
  c.dailyRun = Math.max(c.dailyRun || 0, c.daysInRow);
  if (proof.won) {
    c.dawn = 1;
    if (proof.guesses !== undefined && proof.guesses <= 3) c.early = 1;
    if (proof.guesses === 8) c.sunset = 1;
    c.dailyWinsInRow = (c.dailyWinsInRow || 0) + 1;
    c.orbit = Math.max(c.orbit || 0, c.dailyWinsInRow);
  } else c.dailyWinsInRow = 0;
  return true;
}

/**
 * 游客的旧每日挑战没有本地战绩。沿用已有日历和连续天数，只还原昨天及更早的确切参与日。
 * 超出七天的部分不知道胜负，足迹也不含猜测数。今天的完整结果由结算或恢复路径单独处理。
 * @param {Ledger} state @param {string} date @param {{week: (string | null)[], streak: number}} progress
 */
export function restoreFootprints(state, date, progress) {
  const today = dayStart(date);
  if (!today || !Array.isArray(progress?.week) || progress.week.length !== 7) return;
  const { week, streak } = progress;
  const priorRun = Number.isSafeInteger(streak) && streak > 0 && streak <= 36600
    ? streak - (week[6] === null ? 0 : 1) : 0;
  const start = Math.min(Math.max(6, priorRun), (today - state.lastDay) / DAY - 1);
  for (let ago = start; ago >= 1; ago--) {
    const at = today - ago * DAY;
    const mark = week[6 - ago];
    if (ago <= 6 && mark !== 'won' && mark !== 'lost') continue;
    /** @type {Proof} */
    const proof = { mode: 'daily', day: new Date(at).toISOString().slice(0, 10), at };
    if (mark) proof.won = mark === 'won';
    if (dailyEntry(state, proof)) award(state, proof);
  }
}

/** @param {Ledger} state @param {Fact} game @returns {Rewards} */
export function recordGame(state, game) {
  const { mode, timestamp: at, won, guessCount: guesses, difficulty, targetName, questionCount, multiData: match } = game;
  /** @type {Rewards} */
  const result = { earned: [], gilded: [] };
  if (!MODES.includes(mode) || typeof won !== 'boolean' || !Number.isSafeInteger(at) || at <= 0 || at > 8640000000000000 ||
      !Number.isInteger(guesses) || guesses < 1 || guesses > 200) return result;
  const c = state.counts;
  /** @param {string} key */
  const inc = key => (c[key] = (c[key] || 0) + 1);
  /** @param {string} key @param {number} n */
  const best = (key, n) => { c[key] = Math.max(c[key] || 0, n); };
  /** @type {Proof} */
  const proof = { mode, at, won, guesses };
  if (difficulty && BOT_LEVELS.includes(difficulty)) proof.difficulty = difficulty;

  if (mode === 'single') {
    if (guesses > 8 || !targetName || typeof targetName !== 'string') return result;
    if (won) {
      inc('first');
      if (guesses <= 3) inc('third');
      if (guesses === 8) inc('last');
      if (guesses === 1) inc('bullseye');
      if (difficulty === 'hard') {
        inc('expert');
        if (guesses <= 3) inc('precise');
      }
      if (difficulty && CLASSIC_LEVELS.includes(difficulty)) {
        c['single-' + difficulty] = 1;
        c.trio = CLASSIC_LEVELS.filter(level => c['single-' + level]).length;
      }
      best('run', inc('winsInRow'));
      if (c.lossesInRow >= 2) inc('again');
      if (state.names.length < 50 && !state.names.includes(targetName)) state.names.push(targetName);
      c.roster = state.names.length;
      if (targetName === '真理') inc('istina');
      c.lossesInRow = 0;
    } else {
      c.winsInRow = 0;
      inc('lossesInRow');
    }
  } else if (mode === 'daily') {
    // 题目归属由服务器的 UTC 日期决定。恢复、重开和同日的多标签页只算一次。
    proof.day = game.dailyDate;
    if (guesses > 8 || !dailyEntry(state, proof)) return result;
  } else if (mode === 'turtle' && won) {
    inc('question');
    inc('analyst');
    // 历史记录的 NULL 代表没有采集，不能当作零提问。
    if (typeof questionCount === 'number' && Number.isInteger(questionCount) && questionCount >= 0 && questionCount <= 200) {
      proof.questions = questionCount;
      if (questionCount === 0) inc('silent');
      else {
        if (questionCount <= 5) inc('brief');
        if (questionCount <= 3) inc('terse');
        if (guesses === 1) inc('verdict');
      }
    }
  } else if (mode === 'bot' && won) {
    inc('circuit');
    if (difficulty && BOT_LEVELS.includes(difficulty)) {
      c['bot-' + difficulty] = 1;
      c.spectrum = BOT_LEVELS.filter(level => c['bot-' + level]).length;
      if (difficulty === 'medium') inc('gear');
      if (difficulty === 'hard') inc('override');
      if (difficulty === 'nightmare') inc('nightmare');
    }
  } else if (mode === 'multi') {
    inc('duel');
    if (won) {
      inc('victor');
      inc('arena');
      if (match && [3, 5, 7].includes(match.bestOf) && match.myScore === (match.bestOf + 1) / 2 &&
          Number.isInteger(match.opponentScore) && match.opponentScore >= 0 && match.opponentScore < match.myScore) {
        proof.score = [match.myScore, match.opponentScore];
        if (match.opponentScore === 0) inc('sweep');
        // 首局没得分可能是平局，仅在小局数与胜负比分吻合时才能确定确实落后。
        const rounds = match.rounds;
        if (Array.isArray(rounds) && rounds.length === match.myScore + match.opponentScore &&
            rounds.every(r => typeof r?.won === 'boolean') && rounds.filter(r => r.won).length === match.myScore &&
            !rounds[0].won) inc('reverse');
      }
    }
  }
  state.lastAt = Math.max(state.lastAt, at);
  return award(state, proof);
}

/** @param {Ledger} state @param {Proof} proof @returns {Rewards} */
function award(state, proof) {
  const c = state.counts;
  /** @type {Rewards} */
  const result = { earned: [], gilded: [] };
  // 游客仅统计本机可确认胜负的记录，不能把日历里未知胜负的参与日算成败局。
  if (proof.won !== undefined && ['single', 'multi', 'daily'].includes(proof.mode)) {
    const key = 'games-' + proof.mode;
    c[key] = (c[key] || 0) + 1;
    if (proof.won) c.ticketWins = (c.ticketWins || 0) + 1;
  }
  if (proof.won) {
    c.notes = c.volume = (c.volume || 0) + 1;
    c['mode-' + proof.mode] = 1;
    c.paths = MODES.filter(key => c['mode-' + key]).length;
  }
  for (const badge of BADGES) {
    if (!state.unlocks[badge.id] && c[badge.id] >= badge.goal) {
      state.unlocks[badge.id] = { earned: proof };
      result.earned.push(badge.id);
    }
    const entry = state.unlocks[badge.id];
    if (entry && !entry.gilded && 'gild' in badge && c[badge.gild] >= badge.gildGoal) {
      entry.gilded = proof;
      result.gilded.push(badge.id);
    }
  }
  return result;
}

/** 只接受当前玩家已获得的条目，称号和勋章可独立设置。 @param {Unlocks} unlocks @param {unknown} input @returns {Showcase | null} */
export function readShowcase(unlocks, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 ||
      !('title' in input) || !('pins' in input)) return null;
  const { title, pins } = input;
  const owns = id => typeof id === 'string' && BADGES.some(b => b.id === id) && Object.hasOwn(unlocks, id);
  if ((title !== null && !owns(title)) || !Array.isArray(pins) || pins.length > 3 ||
      new Set(pins).size !== pins.length || !pins.every(owns)) return null;
  return { title, pins };
}

/** @param {Ledger} state @param {unknown} selection @returns {Archive} */
export function archiveView(state, selection) {
  const progress = {};
  for (const badge of BADGES) {
    progress[badge.id] = Math.min(badge.goal, state.counts[badge.id] || 0);
    if ('gild' in badge) progress[badge.gild] = state.counts[badge.gild] || 0;
  }
  return {
    progress, unlocks: state.unlocks,
    ticket: {
      byMode: {
        single: state.counts['games-single'] || 0, multi: state.counts['games-multi'] || 0,
        daily: state.counts['games-daily'] || 0,
      },
      wins: state.counts.ticketWins || 0, registered: null,
    },
    showcase: readShowcase(state.unlocks, selection) ?? { title: null, pins: [] },
  };
}
