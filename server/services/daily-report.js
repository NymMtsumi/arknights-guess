import { DAILY_COLUMNS, DAILY_MAX_GUESSES } from '../../shared/game-rules.js';
import { compareGuess, findCharByName, getAllCharacters, isWin } from '../game-engine.js';

const DAY = 86_400_000;
const COLORS = { wrong: '0', close: '1', correct: '2' };

// 与棋盘的可见列同序。战报不带姓名、稀有度、画师、ID 或用时。
export function dailyGrid(history) {
  if (!history.length) return undefined;
  return history.map(({ comparisons }) => DAILY_COLUMNS.map(key => COLORS[comparisons[key]]).join(''));
}

// 仅还原当天已结算的反馈。旧日志缺项、池中干员已删除等情况只返回分数。
function restoreGrid(row) {
  if (!row.guess_log || !row.target_name || row.guess_count < 1 || row.guess_count > DAILY_MAX_GUESSES) return;
  let log;
  try { log = JSON.parse(row.guess_log); } catch { return; }
  if (!Array.isArray(log) || log.length !== row.guess_count) return;
  const target = findCharByName(row.target_name);
  if (!target) return;
  const pool = getAllCharacters();
  const history = [];
  const seen = new Set();
  for (const entry of log) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    if (seen.has(id)) return;
    seen.add(id);
    const guessed = pool.find(c => c.id === id);
    if (!guessed || isWin(target, guessed) !== (row.won === 1 && history.length === log.length - 1)) return;
    history.push({ comparisons: compareGuess(target, guessed, { includeArtist: false }) });
  }
  return dailyGrid(history);
}

function ownerFilter(userId) {
  return userId ? 'user_id = ?' : 'player_key = ? AND user_id IS NULL';
}

export function todayResult(db, userId, pk, date) {
  if (!userId && !pk) return;
  const row = db.prepare(`
    SELECT won, guess_count, timestamp, target_name, guess_log FROM games
    WHERE ${ownerFilter(userId)} AND daily_date = ? AND mode = 'daily'
  `).get(userId || pk, date);
  if (!row) return;
  return {
    won: row.won === 1, guessCount: row.guess_count, timestamp: row.timestamp,
    targetName: row.target_name, grid: restoreGrid(row),
  };
}

export function dailyProgress(db, userId, pk, date) {
  const week = Array(7).fill(null);
  let streak = 0;
  if (!userId && !pk) return { week, streak };

  // 沿已有的 (身份, daily_date) 唯一索引倒序读，填完近七天且连续段结束就停止。
  // 今天未结算时，昨天结束的连续纪录仍然有效。零猜放弃明确中断连续纪录。
  const rows = db.prepare(`
    SELECT daily_date, won, guess_count FROM games
    WHERE ${ownerFilter(userId)} AND daily_date <= ? AND mode = 'daily'
    ORDER BY daily_date DESC
  `).iterate(userId || pk, date);
  const today = Date.parse(date);
  let expected = 1;
  for (const row of rows) {
    const ago = (today - Date.parse(row.daily_date)) / DAY;
    if (!Number.isInteger(ago) || ago < 0) continue;
    const played = row.guess_count > 0;
    if (ago < week.length) week[week.length - 1 - ago] = played ? (row.won ? 'won' : 'lost') : 'skipped';
    if (ago === 0 || ago === expected) {
      if (played) streak++;
      expected = played ? ago + 1 : -1;
    }
    if (ago >= week.length - 1 && expected !== ago + 1) break;
  }
  return { week, streak };
}
