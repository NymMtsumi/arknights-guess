// 排行榜只统计注册玩家。先在覆盖索引上按 user_id 聚合，再读取个人信息。
export function rankingQuery(mode, difficulty, limit) {
  const total = mode === 'turtle'
    ? 'SUM(COALESCE(question_count, guess_count))'
    : 'SUM(guess_count)';
  const filter = difficulty ? 'AND difficulty = ?' : '';
  const sql = `
    WITH scores AS (
      SELECT user_id, SUM(won) AS wins, COUNT(*) AS totalGames, ${total} AS totalGuesses,
             ROUND(CAST(SUM(won) AS REAL) / CAST(COUNT(*) AS REAL) * 100, 1) AS winRate
        FROM games
       WHERE mode = ? AND user_id IS NOT NULL ${filter}
       GROUP BY user_id
    )
    SELECT u.username, u.display_id, u.nickname,
           s.wins, s.totalGames, s.totalGuesses, s.winRate
      FROM scores s JOIN users u ON u.id = s.user_id
     ORDER BY s.wins DESC, s.winRate DESC, s.user_id ASC
     LIMIT ?`;
  return { sql, params: difficulty ? [mode, difficulty, limit] : [mode, limit] };
}

export function addRankingIndexes(db) {
  // 部分索引跳过游客战绩。保留旧索引，历史和管理查询仍需查询游客。
  db.transaction(() => db.exec(`
    CREATE INDEX IF NOT EXISTS idx_games_rank
      ON games(mode, user_id, won, guess_count, difficulty, question_count)
      WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_games_rank_diff
      ON games(mode, difficulty, user_id, won, guess_count, question_count)
      WHERE user_id IS NOT NULL;
  `))();
}
