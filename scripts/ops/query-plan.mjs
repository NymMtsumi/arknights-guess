// 固定种子的合成数据，只操作内存库。比较结果与访问路径，耗时仅供观测。
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { addRankingIndexes, rankingQuery } from '../../server/database/rankings.js';

const db = new Database(':memory:');
db.exec(`
  CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, display_id TEXT, nickname TEXT);
  CREATE TABLE games(id INTEGER PRIMARY KEY, user_id INTEGER, won INTEGER,
    mode TEXT, difficulty TEXT, guess_count INTEGER, question_count INTEGER);
  CREATE INDEX idx_games_mode_diff ON games(mode, difficulty);
  CREATE INDEX idx_games_mode_user ON games(mode, user_id);
  WITH RECURSIVE users_n(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM users_n WHERE n<1050)
    INSERT INTO users SELECT n,'demo-'||n, NULL, NULL FROM users_n;
  WITH RECURSIVE games_n(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM games_n WHERE n<67000)
    INSERT INTO games SELECT n, CASE WHEN n%5<>0 THEN (n*51%1049)+1 END, (n%7)<4,
      CASE n%13 WHEN 0 THEN 'multi' WHEN 1 THEN 'turtle' WHEN 2 THEN 'bot' ELSE 'single' END,
      CASE n%3 WHEN 0 THEN 'easy' WHEN 1 THEN 'medium' ELSE 'hard' END,
      n%8+1, CASE WHEN n%13=1 AND n%4<>0 THEN n%24+1 END FROM games_n;
`);

function run(sql, params) {
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params).map(s => s.detail);
  const statement = db.prepare(sql);
  const rows = statement.all(...params);
  const ms = Array.from({ length: 7 }, () => {
    const start = performance.now();
    statement.all(...params);
    return performance.now() - start;
  }).sort((a,b) => a - b)[3];
  return { plan, rows, ms };
}

const cases = ['single', 'multi', 'bot', 'turtle'].flatMap(mode =>
  ['', 'easy', 'hard'].map(level => {
    const current = rankingQuery(mode, level, 100);
    const query = `SELECT u.username, u.display_id, u.nickname, SUM(g.won) AS wins,
        COUNT(*) AS totalGames, SUM(${mode === 'turtle' ? 'COALESCE(g.question_count,g.guess_count)' : 'g.guess_count'}) AS totalGuesses,
        ROUND(CAST(SUM(g.won) AS REAL) / CAST(COUNT(*) AS REAL) * 100, 1) AS winRate
      FROM games g JOIN users u ON u.id=g.user_id
      WHERE g.mode=? ${level ? 'AND g.difficulty=?' : ''}
      GROUP BY g.user_id ORDER BY wins DESC, winRate DESC, g.user_id LIMIT ?`;
    return { mode, level, current, before: run(query, current.params) };
  }));

const size = () => db.pragma('page_count', { simple: true }) * db.pragma('page_size', { simple: true });
const initial = size();
addRankingIndexes(db);
for (const { mode, level, current, before } of cases) {
  const after = run(current.sql, current.params);
  assert.deepEqual(after.rows, before.rows);
  const access = after.plan.find(s => s.includes('COVERING INDEX idx_games_rank'));
  assert.ok(access, after.plan.join('\n'));
  console.log(mode, level || 'all', before.ms.toFixed(2) + ' → ' + after.ms.toFixed(2) + ' ms', access);
}
console.log('✓ 匹配全部 ' + cases.length + ' 组榜单。索引新增 ' + (size() - initial) + ' 字节');
db.close();
