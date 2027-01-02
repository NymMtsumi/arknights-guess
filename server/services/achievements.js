import { archiveView, createLedger, isLedger, readShowcase, recordGame } from '../../shared/achievements.js';

function parse(raw) {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

const fields = `
  SELECT id, mode, won, guess_count, difficulty, timestamp, daily_date, question_count,
         CASE WHEN mode = 'single' THEN target_name END AS name,
         CASE WHEN mode = 'multi' THEN multi_data END AS match
  FROM games WHERE user_id = ?`;

function toFact(row) {
  // 兼容 SQLite datetime('now') 留下的 UTC 时间和新记录使用的 ISO 时间。
  const ts = row.timestamp || '';
  return {
    timestamp: Date.parse(ts[10] === ' ' ? ts.replace(' ', 'T') + 'Z' : ts),
    mode: row.mode, won: row.won === 1, guessCount: row.guess_count, difficulty: row.difficulty,
    targetName: row.name, dailyDate: row.daily_date, questionCount: row.question_count,
    multiData: parse(row.match),
  };
}

// 不扫全站。每个账号首次读取或历史认领时按时间构建，此后按 (user_id, rowid) 增量读取。
// 不把原始战绩、对手信息或猜测序列写入返回值。补发旧记录不会刷出一串结算提示。
function sync(db, userId, settlementId) {
  const stored = db.prepare('SELECT * FROM achievement_profiles WHERE user_id = ?').get(userId);
  let state = parse(stored?.ledger);
  let cursor = stored?.last_game_id ?? 0;
  let rewards;
  let rebuild = !isLedger(state);
  const apply = (row, fact) => {
    const changes = recordGame(state, fact);
    if (row.id === settlementId && (changes.earned.length || changes.gilded.length)) rewards = changes;
    cursor = Math.max(cursor, row.id);
  };
  if (!rebuild) {
    for (const row of db.prepare(fields + ' AND id > ? ORDER BY id').iterate(userId, cursor)) {
      const fact = toFact(row);
      // 离线补传的早期战绩需要按真实时间重放，尤其是连胜和首次解锁日期。
      if (fact.timestamp < state.lastAt) { rebuild = true; break; }
      apply(row, fact);
    }
  }
  if (rebuild) {
    const known = state?.unlocks;
    state = createLedger();
    cursor = 0;
    rewards = undefined;
    // 同一天内，空格分隔的历史时间和 ISO 时间不能按字符串排序。
    for (const row of db.prepare(fields + ' ORDER BY julianday(timestamp), id').iterate(userId)) apply(row, toFact(row));
    // 旧时间戳可能把首获时间前移，已见过的成就无需再次弹出。
    if (known && rewards) {
      rewards.earned = rewards.earned.filter(id => !known[id]);
      rewards.gilded = rewards.gilded.filter(id => !known[id]?.gilded);
      if (!rewards.earned.length && !rewards.gilded.length) rewards = undefined;
    }
  }
  if (rebuild || cursor !== stored.last_game_id) {
    db.prepare(`
      INSERT INTO achievement_profiles (user_id, last_game_id, ledger) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET last_game_id = excluded.last_game_id, ledger = excluded.ledger
    `).run(userId, cursor, JSON.stringify(state));
  }
  return { state, selection: parse(stored?.showcase), rewards };
}

export function getArchive(db, userId) {
  const { state, selection } = sync(db, userId);
  return archiveView(state, selection);
}

export function setShowcase(db, userId, input) {
  const { state } = sync(db, userId);
  const selection = readShowcase(state.unlocks, input);
  if (!selection) return null;
  db.prepare('UPDATE achievement_profiles SET showcase = ? WHERE user_id = ?').run(JSON.stringify(selection), userId);
  return archiveView(state, selection);
}

export function settlementRewards(db, userId, gameId) {
  if (!userId) return;
  try {
    return sync(db, userId, gameId).rewards;
  } catch {
    // 游戏已成功落库。陈列是附加功能，不应令客户端重试对局存档。
    console.warn('[Achievements] Deferred until the next archive read.');
  }
}
