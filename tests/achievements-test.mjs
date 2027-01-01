import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { initSchema, backfillGamesUserId } from '../server/db.js';
import { getArchive, setShowcase, settlementRewards } from '../server/services/achievements.js';
import { BADGES, createLedger, recordGame, archiveView, restoreFootprints } from '../shared/achievements.js';

const base = Date.parse('2026-01-01T20:10:00Z');
const game = { mode: 'single', targetName: '阿米娅', guessCount: 3, difficulty: 'hard', won: true, timestamp: base };
function daily(n, overrides) {
  const timestamp = base + n * 86400000;
  return { ...game, mode: 'daily', timestamp, dailyDate: new Date(timestamp).toISOString().slice(0, 10), ...overrides };
}
function memory(t) {
  const db = initSchema(new Database(':memory:'));
  t.after(() => { clearInterval(db._cleanupInterval); db.close(); });
  db.exec("INSERT INTO users(username,password_hash) VALUES ('one','x'),('two','x')");
  const insert = db.prepare(`INSERT INTO games(player_key,user_id,mode,won,guess_count,difficulty,target_name,timestamp,
    question_count,daily_date,multi_data) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  return { db, add: (fact = game, owner = 1) => insert.run('guest', owner, fact.mode, Number(fact.won),
    fact.guessCount, fact.difficulty, fact.targetName, new Date(fact.timestamp).toISOString(), fact.questionCount ?? null,
    fact.dailyDate ?? null, fact.multiData ? JSON.stringify(fact.multiData) : null).lastInsertRowid };
}

test('图集与勋章 ID 一一对应，6 种镀层和挂锁都有大小两种图', () => {
  const css = readFileSync(new URL('../src/components/achievements/medal.module.css', import.meta.url), 'utf8');
  const expected = BADGES.flatMap(b => b.gild ? [b.id, b.id + '-gold'] : [b.id]).concat('secret');
  const ids = Array.from(css.matchAll(/\[data-badge="([\w-]+)"\]::before/g), m => m[1]);
  assert.deepEqual(ids.sort(), expected.sort());
  const assets = Array.from(css.matchAll(/url\("(\/achievements\/.*?\.webp)"\)/g), m => m[1]);
  assert.ok(assets.length > 0);
  for (const asset of assets) {
    assert.ok(assets.includes(asset.replace('-small', '-large')));
    const bytes = readFileSync(new URL('../public' + asset, import.meta.url));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  }
});

test('按 UTC 题目日去重。零猜与无效日期跳过，累计满七天不等于七天连续', () => {
  const s = createLedger();
  for (const n of [0, 1, 1, 2, 3, 4, 5]) recordGame(s, daily(n));
  for (const overrides of [{ guessCount: 0 }, { dailyDate: '2026-02-30' }, { dailyDate: undefined }]) {
    recordGame(s, daily(6, overrides));
  }
  assert.equal(s.counts.week, 6);
  assert.equal(s.unlocks.week, undefined);
  recordGame(s, daily(7, { won: false }));
  assert.equal(s.unlocks.week.earned.day, '2026-01-08');
  assert.equal(s.unlocks.week.gilded, undefined);
  for (let i = 8; i < 14; i++) recordGame(s, daily(i));
  assert.equal(s.unlocks.week.gilded.day, '2026-01-14');
  recordGame(s, daily(16));
  assert.equal(s.counts.dailyRun, 7);
  assert.equal(s.unlocks.week.gilded.day, '2026-01-14');
});

test('游客沿用旧足迹，超出可见七天的参与不推断胜负或猜测数，今天以实际结果为准', () => {
  const s = createLedger();
  const progress = { streak: 11, week: ['won', 'won', 'lost', 'won', 'won', 'won', null] };
  restoreFootprints(s, daily(11).dailyDate, progress);
  assert.equal(s.counts.month, 11);
  assert.equal(s.counts.volume, 5);
  assert.deepEqual(archiveView(s).ticket, { byMode: { single: 0, daily: 6, multi: 0 }, wins: 5, registered: null });
  assert.equal(s.unlocks.dawn.earned.guesses, undefined);
  assert.ok(s.unlocks.orbit && s.unlocks.week.gilded);
  assert.equal(s.unlocks.early, undefined);
  const before = structuredClone(s);
  restoreFootprints(s, daily(11).dailyDate, progress);
  assert.deepEqual(s, before);
  const result = recordGame(s, daily(11));
  assert.deepEqual(result.earned, ['early']);
  assert.equal(s.counts.month, 12);
  const other = createLedger();
  restoreFootprints(other, daily(11).dailyDate, { streak: 7, week: Array(7).fill('won') });
  assert.equal(other.counts.month, 6);
  assert.equal(other.unlocks.week, undefined);
  recordGame(other, daily(11));
  assert.equal(other.unlocks.week.gilded.guesses, 3);
});

test('自建、无有效猜测、缺失的提问次数和可能是平局的首局不发专项勋章', () => {
  const s = createLedger();
  for (const mode of ['custom', 'enemy', 'party', 'unknown']) recordGame(s, { ...game, mode });
  for (const guessCount of [0, -1, 9, 1.5, NaN]) recordGame(s, { ...game, guessCount });
  assert.deepEqual(s, createLedger());
  recordGame(s, { ...game, mode: 'turtle', guessCount: 1, questionCount: null });
  assert.deepEqual(Object.keys(s.unlocks), ['question']);
  const match = { bestOf: 3, myScore: 2, opponentScore: 0, rounds: [{ won: false }, { won: true }, { won: true }] };
  recordGame(s, { ...game, mode: 'multi', multiData: match });
  assert.ok(s.unlocks.sweep);
  assert.equal(s.unlocks.reverse, undefined);
  recordGame(s, { ...game, mode: 'daily', dailyDate: '2026-01-01', targetName: '真理' });
  assert.equal(s.unlocks.istina, undefined);
  assert.doesNotMatch(JSON.stringify(archiveView(s)), /真理|阿米娅|targetName|opponentName|player_key/);
});

test('真实可达的规则覆盖整个目录，首次达成的时间和镀层分别保存', () => {
  const s = createLedger();
  const single = overrides => recordGame(s, { ...game, ...overrides });
  single({ won: false });
  single({ won: false });
  single({ targetName: '真理', guessCount: 1 });
  single({ difficulty: 'easy', guessCount: 8 });
  single({ difficulty: 'medium' });
  for (let i = 1; i <= 100; i++) single({ timestamp: base + i, targetName: 'fixture-' + i });
  for (let i = 1; i <= 30; i++) recordGame(s, daily(i, { guessCount: i === 1 ? 8 : 3 }));
  for (let i = 0; i < 10; i++) single({ mode: 'turtle', questionCount: i, guessCount: 1 });
  for (const difficulty of ['easy', 'medium', 'hard', 'nightmare']) single({ mode: 'bot', difficulty });
  for (let i = 0; i < 10; i++) single({ mode: 'multi', multiData: {
    bestOf: 3, myScore: 2, opponentScore: i % 2, rounds: i % 2 ? [{ won: false }, { won: true }, { won: true }] : [{ won: true }, { won: true }],
  } });
  assert.equal(new Set(BADGES.map(b => b.id)).size, 36);
  assert.equal(BADGES.filter(b => b.gild).length, 6);
  for (const badge of BADGES) {
    assert.ok(s.unlocks[badge.id]?.earned, badge.id);
    if (badge.gild) assert.ok(s.unlocks[badge.id].gilded, badge.id);
  }
  assert.equal(s.unlocks.run.earned.at, base);
  assert.equal(s.unlocks.run.gilded.at, base + 4);
  assert.equal(s.names.length, 50);
  assert.deepEqual(archiveView(s).ticket, { byMode: { single: 105, daily: 30, multi: 10 }, wins: 143, registered: null });
});

test('混合 UTC 时间格式按实际时间补发，破损缓存可重建，陈列不丢失', t => {
  const { db, add } = memory(t);
  add(game);
  const later = add({ ...game, timestamp: base + 3600000 });
  db.prepare("UPDATE games SET timestamp = datetime(timestamp) WHERE id = ?").run(later);
  const selection = { title: 'first', pins: ['first'] };
  assert.equal(setShowcase(db, 1, selection).unlocks.first.earned.at, base);
  db.exec("UPDATE achievement_profiles SET ledger = json_remove(ledger, '$.counts') WHERE user_id = 1");
  const profile = getArchive(db, 1);
  assert.equal(profile.progress.notes, 2);
  assert.deepEqual(profile.showcase, selection);
});

test('按账号增量补发。其他玩家、重复读取、旧局重放均不增加计数', t => {
  const { db, add } = memory(t);
  for (let i = 0; i < 110; i++) add({ ...game, timestamp: base + i });
  add({ ...game, targetName: '真理' }, 2);
  const state = getArchive(db, 1);
  assert.ok(state.unlocks.volume);
  assert.equal(state.unlocks.istina, undefined);
  const before = db.prepare('SELECT total_changes() n').get().n;
  assert.deepEqual(getArchive(db, 1), state);
  assert.equal(db.prepare('SELECT total_changes() n').get().n, before);
  const changes = settlementRewards(db, 1, add({ ...game, timestamp: base + 110, targetName: '真理' }));
  assert.deepEqual(changes, { earned: ['istina'], gilded: [] });
  const earlier = { ...game, timestamp: base - 100 };
  assert.equal(settlementRewards(db, 1, add(earlier)), undefined);
  assert.equal(getArchive(db, 1).unlocks.first.earned.at, earlier.timestamp);
  assert.equal(getArchive(db, 2).progress.notes, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n, 113);
});

test('绑定旧游客游戏能发现游标前的记录。拒绝未获勋章、重复、越界、原型名和额外字段', t => {
  const { db, add } = memory(t);
  add(daily(0), null);
  add(game);
  const selection = { title: 'first', pins: ['third', 'first'] };
  assert.deepEqual(setShowcase(db, 1, selection).showcase, selection);
  for (const bad of [
    null, { ...selection, title: 'month' }, { ...selection, pins: ['month'] }, { ...selection, pins: ['first', 'first'] },
    { ...selection, pins: ['first', 'third', 'last', 'today'] }, { ...selection, pins: ['__proto__'] },
    { ...selection, title: 'constructor' }, { ...selection, user_id: 2 }, { ...selection, unlocks: { month: {} } },
  ]) assert.equal(setShowcase(db, 1, bad), null);
  assert.equal(setShowcase(db, 2, selection), null);
  assert.equal(getArchive(db, 1).unlocks.today, undefined);
  assert.equal(backfillGamesUserId(db, 1, 'guest'), 1);
  const archive = getArchive(db, 1);
  assert.ok(archive.unlocks.today);
  assert.deepEqual(archive.showcase, selection);
  assert.deepEqual(getArchive(db, 2).showcase, { title: null, pins: [] });
  assert.deepEqual(setShowcase(db, 1, { title: null, pins: [] }).showcase, { title: null, pins: [] });
});

test('成就存储损坏不使已保存对局变为失败，重新建表后可以恢复', t => {
  const { db, add } = memory(t);
  const id = add();
  db.exec('DROP TABLE achievement_profiles');
  assert.equal(settlementRewards(db, 1, id), undefined);
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n, 1);
  clearInterval(db._cleanupInterval);
  initSchema(db);
  assert.ok(getArchive(db, 1).unlocks.first);
});
