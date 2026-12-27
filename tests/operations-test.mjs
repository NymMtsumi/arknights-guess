import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { io } from 'socket.io-client';
import { initSchema, backfillGamesUserId } from '../server/db.js';
import { rankingQuery } from '../server/database/rankings.js';
import { loadCharacters } from '../server/characters.js';
import { readiness, gameStats, versionInfo } from '../server/services/status.js';
import { previewAllowed, previewOrigin } from '../server/services/preview.js';
import { isAllowedOrigin } from '../server/utils.js';
import { makeDbPath, startBackend, killBackend, waitForBackend, cleanupDb } from './helpers.mjs';
import { loadTsModule } from './_ts-load.mjs';

const preview = 'https://branch-123.arknights-guess.pages.dev';
const production = 'https://www.arknights-guess.online';
const base = 'https://ws.arknights-guess.online';

function memory(t) {
  const db = initSchema(new Database(':memory:'));
  t.after(() => { clearInterval(db._cleanupInterval); db.close(); });
  return db;
}

test('数据库重启保留存量记录，登录只关联无冲突的战绩', t => {
  const db = memory(t);
  db.exec(`
    INSERT INTO users(username,password_hash,email,player_key)
      VALUES('a','-','first@example.invalid','p_a'),('b','-','FIRST@example.invalid','p_b');
    INSERT INTO games(player_key, user_id, target_name, daily_date) VALUES
      ('p_b',1,'','2026-12-25'),('p_a',NULL,'','2026-12-25'),
      ('p_a',NULL,'test',NULL),('test',NULL,'',NULL);
  `);
  const snapshot = () => [
    db.prepare('SELECT * FROM users ORDER BY id').all(),
    db.prepare('SELECT * FROM games ORDER BY id').all(),
  ];
  const before = snapshot();
  clearInterval(db._cleanupInterval);
  initSchema(db);
  assert.deepEqual(snapshot(), before);
  assert.equal(backfillGamesUserId(db, 1, 'p_a'), 1);
  assert.deepEqual(db.prepare('SELECT user_id FROM games ORDER BY id').pluck().all(), [1, null, 1, null]);
  assert.equal(backfillGamesUserId(db, 1, 'p_a'), 0);
});

test('健康检查实际读取两张业务表与已加载的干员数据', t => {
  const db = memory(t);
  loadCharacters();
  assert.equal(readiness(db).ok, true);
  assert.equal(versionInfo().dataVersion, createHash('sha256').update(readFileSync('server/characters.json')).digest('hex'));
  db.exec('DROP TABLE games');
  assert.equal(db.prepare('SELECT 1').pluck().get(), 1);
  assert.equal(readiness(db).ok, false);
});

test('按模式及难度过滤，忽略游客，兼容老海龟汤战绩', t => {
  const db = memory(t);
  db.exec(`INSERT INTO users(username,password_hash) VALUES('one','-'),('two','-');
    INSERT INTO games(player_key,user_id,mode,won,difficulty,guess_count,question_count) VALUES
      ('a',1,'turtle',1,'hard',1,9),('a',1,'turtle',0,'easy',2,NULL),
      ('a',1,'multi',1,'hard',1,NULL),('b',2,'turtle',1,'hard',2,8),
      ('c',NULL,'turtle',1,'hard',1,1);`);
  const query = level => {
    const { sql, params } = rankingQuery('turtle', level, 100);
    return db.prepare(sql).all(...params).map(row => [row.username, row.totalGames, row.winRate, row.totalGuesses]);
  };
  assert.deepEqual(query(''), [['two', 1, 100, 8], ['one', 2, 50, 11]]);
  assert.deepEqual(query('hard'), [['one', 1, 100, 9], ['two', 1, 100, 8]]);
  assert.deepEqual(query('easy'), [['one', 1, 0, 2]]);
});

test('发布前对局状态不受统计缓存影响，包含派对及每日', () => {
  const normal = new Map([[1, { started: false }]]);
  const party = new Map([[1, { started: true }], [2, { started: true, finished: true }]]);
  const read = () => gameStats({ engine: { clientsCount: 4 } }, normal, party, () => 1);
  assert.deepEqual(read(), { connections: 4, rooms: 1, playing: 0, parties: 2, partyPlaying: 1, dailyPlaying: 1 });
  normal.get(1).started = true;
  assert.equal(read().playing, 1);
});

test('预览分支优先使用隔离地址，HTTP 与两个 Socket.IO 入口使用相同路径', async t => {
  const { mod, cleanup } = await loadTsModule('src/config/endpoints.ts');
  t.after(cleanup);
  assert.deepEqual(mod.endpoints(new URL(preview).hostname, base), {
    api: base + '/preview', origin: base, path: '/preview/socket.io',
  });
  assert.equal(mod.endpoints('www.arknights-guess.online').api, base);
  assert.equal(mod.endpoints('www.arknights-guess.online', 'http://localhost:3001').api, base);
  assert.equal(mod.endpoints('localhost', 'ws://localhost:3101/').api, 'http://localhost:3101');
  assert.equal(mod.endpoints('localhost', 'wss://example.org/path/').path, '/path/socket.io');
  assert.ok(previewOrigin(preview));
  assert.equal(isAllowedOrigin(preview), false);
  for (const denied of [production, preview + '.invalid', 'http://site.arknights-guess.pages.dev', 'https://other.pages.dev']) {
    assert.equal(previewOrigin(denied), false);
  }
  assert.equal(previewAllowed('POST', '/api/deploy'), false);
  assert.equal(previewAllowed('POST', '/api/new-route'), false);
});

function joinSocket(address, origin, transport) {
  return new Promise((resolve, reject) => {
    const s = io(address, {
      transports: [transport], forceNew: true, reconnection: false, timeout: 5000,
      extraHeaders: { Origin: origin },
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', err => { s.close(); reject(err); });
  });
}

test('独立预览进程不会打开指定数据库、发送凭据或接受生产来源', { timeout: 45_000 }, async t => {
  const dbPath = makeDbPath('isolation');
  const port = Number(process.env.SMOKE_PREVIEW_PORT || 3192);
  const addr = 'http://127.0.0.1:' + port;
  const child = startBackend({ port, dbPath, extraEnv: {
    APP_PREVIEW: '1', DEPLOY_TOKEN: 'test-only', WEBAG_RELEASE: 'a'.repeat(40),
  } });
  t.after(async () => {
    await killBackend(child);
    await cleanupDb(dbPath);
  });
  await waitForBackend(port);
  const headers = { Origin: preview, Cookie: 'guest_id=g_not_a_preview_guest', Authorization: 'Bearer invalid' };
  const info = await (await fetch(addr + '/api/health', { headers })).json();
  assert.equal(info.ok, true);
  assert.equal(info.environment, 'preview');
  assert.equal(info.commit, 'a'.repeat(40));
  const identity = await fetch(addr + '/api/guest-identity', { headers });
  assert.equal(identity.headers.get('set-cookie'), null);
  assert.equal(identity.headers.get('access-control-allow-origin'), preview);
  assert.notEqual((await identity.json()).key, 'g_not_a_preview_guest');
  const blocked = await fetch(addr + '/api/health', { headers: { Origin: production } });
  assert.equal(blocked.status, 403);
  for (const path of ['login', 'register', 'send-verification', 'forgot-password', 'admin/tokens', 'deploy']) {
    const denied = await fetch(addr + '/api/' + path, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(denied.status, 403, path);
  }
  for (const transport of ['polling', 'websocket']) {
    await assert.rejects(joinSocket(addr, production, transport));
    const s = await joinSocket(addr, preview, transport);
    s.close();
  }
  assert.equal(existsSync(dbPath), false);
});
