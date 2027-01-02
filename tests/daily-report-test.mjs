import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import Database from 'better-sqlite3';
import { initSchema } from '../server/db.js';
import { loadCharacters, pickDailyTarget } from '../server/characters.js';
import { getAllCharacters } from '../server/game-engine.js';
import { registerDailyRoutes } from '../server/routes/daily.js';

loadCharacters();
const today = new Date().toISOString().slice(0, 10);
const date = n => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10);
const account = 'p_aaaaaaaaaaaa';
const guest = 'p_bbbbbbbbbbbb';
const answer = pickDailyTarget('hard').name;
const wrong = getAllCharacters().filter(c => c.name !== answer).slice(0, 8);

function setup(t) {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare('INSERT INTO users(id, username, player_key, password_hash) VALUES (1, ?, ?, ?)').run('fixture', account, 'unused');
  const daily = registerDailyRoutes({
    db, verifyToken: token => token === 'fixture' ? { userId: 1 } : null,
    checkRateLimit: () => true, getClientIP: () => 'localhost', invalidateLeaderboardCache() {},
  });
  t.after(() => { daily.stopDailySweep(); clearInterval(db._cleanupInterval); db.close(); });
  function seed(daysAgo, pk, won = true, count = 3, log = null) {
    db.prepare("INSERT INTO games(player_key,user_id,mode,daily_date,target_name,won,guess_count,guess_log,difficulty) VALUES (?,?,'daily',?,?,?,?,?,'hard')")
      .run(pk, pk === account ? 1 : null, date(daysAgo), answer, Number(won), count, log);
  }
  async function call(pk, body, authenticated = false, cookie = '') {
    const req = Readable.from(body ? [JSON.stringify({ player_key: pk, ...body })] : []);
    req.headers = { 'x-player-key': pk, cookie, ...(authenticated && { authorization: authenticated === true ? 'Bearer fixture' : 'Bearer expired' }) };
    const result = {};
    const res = { writeHead(code, headers) { result.code = code; result.headers = headers; }, end(data) { result.data = JSON.parse(data); } };
    await (body ? daily.handleDailyGuess : daily.handleDailyStatus)(req, res);
    return result;
  }
  return { db, seed, call, active: daily.activeDailyGames, status: async (pk, auth) => (await call(pk, null, auth)).data };
}

test('未结算时不返回答案。已登录用户与游客足迹分开，连续参与可超过七天', async t => {
  const { seed, status, call } = setup(t);
  for (let n = 1; n <= 9; n++) seed(n, account, n !== 2);
  seed(1, guest);
  const before = await status(guest, true);
  assert.equal(before.result, undefined);
  assert.equal(before.progress.streak, 9);
  assert.deepEqual(before.progress.week, ['won','won','won','won','lost','won',null]);
  assert.equal((await status(guest)).progress.streak, 1);
  const done = await call(guest, { date: today, name: answer }, true);
  assert.equal(done.data.progress.streak, 10);
  assert.equal(done.data.date, today);
  assert.equal((await status(account)).played, false);
  assert.equal((await status(account)).progress.streak, 0);
  assert.equal((await status(guest, true)).result.guessCount, 1);
});

test('游客刷新后恢复结算格子，不能再次计分，不暴露内部日志', async t => {
  const { seed, status, call, db } = setup(t);
  seed(3, guest);
  seed(1, guest);
  await call(guest, { name: wrong[0].name });
  assert.equal((await status(guest)).inProgress, true);
  const { data } = await call(guest, { name: answer });
  assert.equal(data.won, true);
  const refreshed = await status(guest);
  assert.deepEqual(data.progress, refreshed.progress);
  assert.deepEqual(refreshed.progress, { streak: 2, week: [null,null,null,'won',null,'won','won'] });
  assert.equal(refreshed.result.grid.length, 2);
  assert.ok(refreshed.result.grid.every(row => /^[012]{8}$/.test(row)));
  assert.ok(!JSON.stringify(refreshed).includes(wrong[0].id));
  assert.equal((await call(guest, { giveUp: true })).code, 409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM games').get().n, 3);
});

test('昨日页面不能消耗今日机会，零猜放弃不增加连续参与', async t => {
  const { seed, call, status } = setup(t);
  seed(1, guest);
  const stale = await call(guest, { date: date(1), giveUp: true });
  assert.equal(stale.code, 409);
  assert.equal(stale.data.expiredDate, true);
  assert.equal((await status(guest)).played, false);
  const { data } = await call(guest, { date: today, giveUp: true });
  assert.equal(data.guessCount, 0);
  assert.equal(data.progress.streak, 0);
  assert.equal(data.progress.week.at(-1), 'skipped');
});

test('八次猜错也计为参与，刷新后可查看全部格子', async t => {
  const { call, status } = setup(t);
  for (const char of wrong) await call(guest, { name: char.name });
  const done = await status(guest);
  assert.equal(done.result.won, false);
  assert.equal(done.progress.streak, 1);
  assert.equal(done.progress.week.at(-1), 'lost');
  assert.equal(done.result.grid.length, 8);
});

test('缺失或残损的旧日志只显示分数，历史记录不被改写', async t => {
  const { status, seed, db } = setup(t);
  seed(0, guest, true, 3, '{');
  const changes = db.prepare('SELECT total_changes()').pluck();
  const n = changes.get();
  const ready = await status(guest);
  assert.equal(ready.result.guessCount, 3);
  assert.equal(ready.result.grid, undefined);
  assert.equal(ready.progress.streak, 1);
  assert.equal(changes.get(), n);
});

test('同一个游客的状态和提交优先使用显式标识。账号键不能访问未认领的旧行', async t => {
  const { seed, db, call, status } = setup(t);
  const other = 'p_cccccccccccc';
  seed(1, guest);
  seed(0, other);
  const cookie = 'player_key=' + other;
  const active = await call(guest, null, false, cookie);
  assert.equal(active.data.played, false);
  assert.equal(active.data.progress.streak, 1);
  assert.equal((await call(guest, { name: answer }, false, cookie)).data.progress.streak, 2);
  assert.equal((await call('', null, false, cookie)).data.result.guessCount, 3);
  db.prepare("UPDATE games SET player_key=? WHERE player_key=?").run(account, other);
  const blocked = await status(account);
  assert.equal(blocked.result, undefined);
  assert.deepEqual(blocked.progress.week, Array(7).fill(null));
  assert.equal((await call(account, { name: answer })).code, 401);
});

test('允许旧版字符串 ID 日志，移除不完整、重复或与结算矛盾的反馈', async t => {
  const { seed, db, status } = setup(t);
  const target = getAllCharacters().find(c => c.name === answer);
  seed(0, guest, true, 2, JSON.stringify([wrong[0].id, target.id]));
  const { result } = await status(guest);
  assert.equal(result.grid.at(-1), '22222222');
  const update = db.prepare('UPDATE games SET guess_log = ?');
  for (const log of [null, 'null', '[]', '[null,null]', JSON.stringify([wrong[0].id, wrong[0].id]),
    JSON.stringify([target.id, wrong[0].id]), JSON.stringify(['missing', target.id])]) {
    update.run(log);
    assert.equal((await status(guest)).result.grid, undefined);
  }
});

test('放弃后保留有效猜测，零猜日之后重新累计。另一个页面收到冲突', async t => {
  const { call, seed, status } = setup(t);
  seed(3, guest);
  seed(2, guest, false, 0);
  seed(1, guest, false, 4);
  const attempt = await call(guest, { name: wrong[0].name, date: today });
  assert.equal(attempt.data.target, undefined);
  const end = await call(guest, { giveUp: true, date: today });
  assert.equal(end.data.guessCount, 1);
  assert.deepEqual(end.data.progress, { week: [null, null, null, 'won', 'skipped', 'lost', 'lost'], streak: 2 });
  assert.equal((await call(guest, { name: answer, date: today })).code, 409);
  assert.deepEqual((await status(guest)).result.grid, end.data.grid);
});

for (const [label, attempts, last, won] of [
  ['第一猜命中', 0, { name: answer }, true],
  ['第八猜命中', 7, { name: answer }, true],
  ['第八猜未中', 7, { name: wrong[7].name }, false],
  ['中途放弃', 3, { giveUp: true }, false],
  ['零猜放弃', 0, { giveUp: true }, false],
]) {
  test(label + '写库失败后同步原棋盘，重试只结算一次', async t => {
    const { db, call, status, active } = setup(t);
    for (const c of wrong.slice(0, attempts)) await call(guest, { name: c.name });
    const before = await status(guest);
    db.pragma('query_only = ON');
    await assert.rejects(call(guest, last), { code: 'SQLITE_READONLY' });
    db.pragma('query_only = OFF');
    const synced = await status(guest);
    assert.equal(synced.played, false);
    assert.deepEqual(synced.history, before.history);
    assert.equal(synced.remainingGuesses, before.remainingGuesses);
    assert.equal(active(), attempts ? 1 : 0);
    assert.equal(db.prepare('SELECT COUNT(*) FROM games').pluck().get(), 0);

    const count = attempts + (last.giveUp ? 0 : 1);
    const retry = await call(guest, last);
    assert.equal(retry.code, 200);
    assert.equal(retry.data.guessCount, count);
    assert.equal(retry.data.won, won);
    assert.equal((await call(guest, { name: answer })).code, 409);
    assert.equal(active(), 0);
    const rows = db.prepare('SELECT guess_count, won, guess_log FROM games').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].guess_count, count);
    assert.equal(rows[0].won, +won);
    assert.equal(JSON.parse(rows[0].guess_log || '[]').length, count);
    assert.deepEqual((await status(guest)).result.grid, retry.data.grid);
  });
}

test('新游客在开局前取得标识，不开新局，不回显任何已有标识', async t => {
  const { call, active, db } = setup(t);
  const fresh = await call('');
  const key = fresh.data.player_key;
  assert.match(key, /^p_[A-Za-z0-9_-]{12,}$/);
  assert.match(fresh.headers['Set-Cookie'], /HttpOnly/);
  assert.ok(fresh.headers['Set-Cookie'].startsWith('player_key=' + key + ';'));
  assert.equal(active(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM games').pluck().get(), 0);
  await call(key, { name: answer });
  const cookieOnly = await call('', null, false, 'player_key=' + key);
  assert.equal(cookieOnly.data.result.won, true);
  for (const known of [cookieOnly, await call(key), await call('', null, true), await call(account)]) {
    assert.equal(known.data.player_key, undefined);
    assert.equal(known.headers['Set-Cookie'], undefined);
  }
});


test('实时反馈与进行中历史只展示八列，隐藏稀有度、画师和内部耗时', async t => {
  const { call, status } = setup(t);
  const first = await call(guest, { name: wrong[0].name });
  const board = await status(guest);
  const last = await call(guest, { name: answer });
  const expected = ['class', 'subclass', 'faction', 'race', 'gender', 'releaseYear', 'position', 'tags'];
  for (const step of [first.data, board.history[0], last.data]) {
    assert.deepEqual(Object.keys(step.comparisons), expected);
  }
  assert.deepEqual(Object.keys(board.history[0]).sort(), ['comparisons', 'name']);
});

test('失效登录状态不降级为新游客，也不消耗旧游客的机会', async t => {
  const { call, active, db } = setup(t);
  for (const body of [null, { name: wrong[0].name }, { giveUp: true }]) {
    const res = await call('', body, 'expired', 'player_key=' + guest);
    assert.equal(res.code, 401);
    assert.equal(res.headers['Set-Cookie'], undefined);
  }
  assert.equal(active(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM games').pluck().get(), 0);
});
