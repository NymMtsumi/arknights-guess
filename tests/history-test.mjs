import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { loadTsModule } from './_ts-load.mjs';

// 浏览器本地缓存和响应都在进程内模拟，任何意外请求都失败。
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
} });
globalThis.window = { location: { hostname: 'localhost' } };
const { mod: auth, cleanup } = await loadTsModule('src/lib/auth.ts');
const { mod: stats, cleanup: cleanupStats } = await loadTsModule('src/lib/stats.ts');
const { mod: archive, cleanup: cleanupArchive } = await loadTsModule('src/lib/achievements/client.ts');
const key = 'arknights-guess-history';
const history = () => JSON.parse(storage.get(key) || '[]');
const write = rows => storage.set(key, JSON.stringify(rows));
const single = (timestamp, more = {}) => ({ timestamp, targetName: 'A', won: true, guessCount: 2, difficulty: 'easy', ...more });
const multi = { timestamp: 4000, mode: 'multi', won: true, bestOf: 3, myScore: 2, opponentScore: 1, opponentName: 'G',
  rounds: [{ targetName: 'A', won: true, guessCount: 3 }] };
const account = 'p_account';
const guest = 'p_guest';
const calls = [];
let handler;

beforeEach(() => {
  storage.clear();
  auth.clearAuth();
  calls.length = 0;
  handler = () => ({});
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const data = JSON.parse(options?.body ?? '{}');
    calls.push({ path, data });
    if (path === '/api/login') return Response.json({ player_key: account, username: 'tester', userId: 12, token: 'local-test' });
    if (path === '/api/logout') return Response.json({ ok: true });
    const response = await handler(path, data);
    return response instanceof Response ? response : Response.json(response);
  };
});
after(cleanup);
after(cleanupStats);
after(cleanupArchive);

test('部分确认只归属成功记录，退出后未确认战绩仍可由原账号重试', async () => {
  storage.set('player_key', guest);
  write([single(1000), single(2000, { player_key: guest }), single(3000)]);
  handler = path => path === '/api/sync' ? { results: ['new', 'bad', 'dup'] } : { success: true };
  await auth.login('tester', 'local');
  assert.deepEqual(history().map(row => row.player_key), [account, guest, account]);
  assert.equal(calls.filter(item => item.path === '/api/sync').length, 1);
  await auth.logout();
  assert.deepEqual(history().map(row => row.timestamp), [2000]);
  calls.length = 0;
  await auth.migrateGuestDataToAccount('p_different');
  assert.equal(calls.length, 0);
  handler = () => ({ results: ['new'] });
  await auth.login('tester', 'local');
  assert.equal(history()[0]?.player_key, account);
  assert.equal(calls.find(item => item.path === '/api/sync')?.data.games.length, 1);
});

test('中断后不会永久卡在迁移中，重试只补未确认记录', async () => {
  write([single(1000)]);
  handler = () => { throw new Error('simulated disconnect'); };
  await auth.migrateGuestDataToAccount(account);
  assert.equal(history().length, 1);
  assert.equal(history()[0]._migrating, undefined);
  handler = () => ({ results: ['dup'] });
  await auth.migrateGuestDataToAccount(account);
  await auth.migrateGuestDataToAccount(account);
  assert.equal(calls.length, 2);
  assert.equal(history()[0].player_key, account);
});

test('旧标识已属于另一账号时禁止导入，其他独立游客记录仍可同步', async () => {
  storage.set('player_key', guest);
  write([single(1000, { player_key: guest }), single(2000)]);
  handler = path => path === '/api/link-player-key' ? Response.json({}, { status: 409 }) : { results: ['new'] };
  await auth.login('tester', 'local');
  assert.equal(calls.find(item => item.path === '/api/sync')?.data.games.length, 1);
  assert.equal(history()[0].player_key, guest);
  assert.equal(history()[1].player_key, account);
});

test('多人和自定义上报保留比分、回合与选项，排除未知模式', async () => {
  const custom = { attributes: ['artist'], maxGuesses: 7, roundTime: 90000, difficulty: 'medium' };
  write([multi, { ...multi, mode: 'custom', custom }, single(3000, { mode: 'future' })]);
  handler = () => ({ saved: true });
  await auth.migrateGuestDataToAccount(account);
  assert.deepEqual(calls.map(item => item.data.mode), ['multi', 'custom']);
  assert.ok(calls.every(item => item.data.source === 'guest-history'));
  assert.deepEqual(calls[0].data.multiData.rounds, multi.rounds);
  assert.equal(calls[0].data.multiData.myScore, 2);
  assert.equal(calls[1].data.multiData.roundTime, custom.roundTime);
  assert.equal(history()[0].player_key, account);
  assert.equal(history()[2].player_key, undefined);
});

test('提交期间新增的记录不被覆盖，时间相同的记录按服务端结果逐行确认', async () => {
  write([single(1000), single(1000, { difficulty: 'hard' })]);
  handler = () => {
    write([single(9999), ...history()]);
    return { results: ['bad', 'new'] };
  };
  await auth.migrateGuestDataToAccount(account);
  assert.equal(history().length, 3);
  assert.deepEqual(history().map(row => row.player_key), [undefined, undefined, account]);
});

test('历史按两端一一对应合并，保留短时间内重复猜同一干员及每日挑战', async () => {
  auth.setToken('mock');
  handler = () => ({ history: [
    single(5001), single(5001, { mode: 'daily' }), single(5100),
    { ...multi, mode: 'custom', custom: {} },
  ] });
  const remote = await stats.fetchHistoryFromServer();
  assert.equal(remote[1].mode, 'daily');
  assert.deepEqual(remote[3].custom?.attributes, []);
  assert.equal(stats.mergeHistories([single(4999), single(5100)], remote).length, 4);
  assert.equal(stats.mergeHistories([single(2000), single(2100)], []).length, 2);
  assert.equal(stats.mergeHistories([single(2000)], [single(2001, { won: false })]).length, 2);
  assert.equal(stats.mergeHistories([multi], [{ ...multi, bestOf: 5 }]).length, 2);
  const same = { ...multi, opponentName: 'G<text>', rounds: [{ ...multi.rounds[0], targetName: 'Local' }] };
  assert.deepEqual(stats.mergeHistories([same], [multi]), [same]);
});

test('绑定游客身份时断网，下一次登录同一账号会先重新确认归属', async () => {
  storage.set('player_key', guest);
  write([single(1000, { player_key: guest })]);
  handler = () => { throw new Error('simulated disconnect'); };
  await auth.login('tester', 'local');
  assert.ok(!calls.some(item => item.path === '/api/sync'));
  assert.equal(history()[0]?.player_key, guest);
  await auth.logout();
  calls.length = 0;
  handler = path => path === '/api/link-player-key' ? { success: true } : { results: ['new'] };
  await auth.login('tester', 'local');
  assert.deepEqual(calls.map(item => item.path), ['/api/login', '/api/link-player-key', '/api/sync']);
  assert.equal(history()[0]?.player_key, account);
});

test('同步过程中切换了账号，后续请求不使用新账号身份提交旧战绩', async () => {
  write([single(1000), multi]);
  handler = () => {
    storage.set('arknights-auth-token', 'another-session');
    return { results: ['new'] };
  };
  await auth.login('tester', 'local');
  assert.equal(calls.filter(item => item.path === '/api/save-game').length, 0);
  assert.equal(history()[1]._pendingFor, account);
});

test('另一个标签页切换用户时更新缓存，未变化时保留相同引用', () => {
  auth.setUser({ username: 'first', userId: 1 });
  assert.equal(auth.getUser(), auth.getUser());
  storage.set('arknights-auth-user', JSON.stringify({ username: 'second', userId: 2 }));
  assert.equal(auth.getUser()?.userId, 2);
  storage.delete('arknights-auth-user');
  assert.equal(auth.getUser(), null);
});

test('待确认的游客身份只由原账号重试，拒绝与当前账号不匹配的响应', async () => {
  storage.set('player_key', guest);
  write([single(1000, { player_key: guest })]);
  handler = () => Response.json({}, { status: 429 });
  await auth.login('tester', 'local');
  await auth.logout();
  calls.length = 0;
  await auth.acceptLogin({ username: 'other', userId: 2, player_key: 'p_other', token: 'other-session' });
  assert.equal(calls.length, 0);
  await auth.logout();
  handler = () => ({ success: true, player_key: 'p_other' });
  await auth.login('tester', 'local');
  assert.equal(calls.filter(item => item.path === '/api/link-player-key').length, 1);
  assert.ok(!calls.some(item => item.path === '/api/sync'));
  assert.equal(history()[0].player_key, guest);
});

test('登录后直接保存遇到断网，退出和切换账号均不清掉未确认记录', async () => {
  await auth.login('tester', 'local');
  handler = () => { throw new Error('simulated lost response'); };
  stats.saveGameStats(true, 2, 'easy', 'A');
  stats.saveMultiGameStats(multi);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(history().length, 2);
  await auth.logout();
  assert.equal(history().length, 2);
  assert.equal(stats.loadHistory().length, 0);
  calls.length = 0;
  await auth.acceptLogin({ username: 'other', userId: 2, player_key: 'p_other', token: 'other' });
  assert.equal(stats.loadHistory().length, 0);
  assert.equal(calls.length, 0);
  await auth.logout();
  handler = path => path === '/api/sync' ? { results: ['dup'] } : { saved: true, duplicate: true };
  await auth.login('tester', 'local');
  assert.deepEqual(calls.slice(-2).map(item => item.path), ['/api/sync', '/api/save-game']);
  assert.ok(history().every(row => !row._pendingFor && row.player_key === account));
  await auth.logout();
  assert.deepEqual(history(), []);
});

test('保存回执乱序到达时只确认原记录，猜测序列不写入本地历史', async () => {
  await auth.login('tester', 'local');
  let resolveFirst;
  const first = new Promise(resolve => { resolveFirst = resolve; });
  handler = (_path, data) => data.targetName === 'A' ? first : { saved: false };
  const guesses = [{ id: 'test', t: 150, r: 1 }];
  stats.saveGameStats(true, 2, 'easy', 'A', 'single', guesses);
  stats.saveGameStats(false, 8, 'hard', 'B');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.find(item => item.path === '/api/save-game').data.guesses, guesses);
  assert.ok(!storage.get(key).includes('guesses'));
  assert.ok(history().every(row => row._pendingFor === account));
  resolveFirst({ saved: true });
  await new Promise(resolve => setImmediate(resolve));
  await auth.logout();
  assert.deepEqual(history().map(row => row.targetName), ['B']);
});

test('每日挑战不走经典存档或登录补传，游客的多人战绩只保存在本地', async () => {
  stats.saveMultiGameStats(multi);
  assert.equal(calls.length, 0);
  handler = () => ({ saved: true });
  await auth.login('tester', 'local');
  calls.length = 0;
  stats.saveGameStats(true, 2, 'hard', 'A', 'daily');
  await auth.migrateGuestDataToAccount(account);
  assert.equal(calls.length, 0);
  assert.equal(stats.loadHistory()[0].mode, 'daily');
});

test('游客历史只回填一次，超过 80 局和首次领取游客键后仍保留称号与陈列', async () => {
  write([single(1000, { targetName: '真理' }), single(1001, { _pendingFor: account }), single(1002, { player_key: 'p_other' })]);
  assert.equal((await archive.readArchive()).progress.notes, 1);
  stats.saveGameStats(true, 3, 'hard', 'A');
  stats.saveCustomGameStats({ ...multi, custom: { attributes: [], maxGuesses: 8, roundTime: 60000, difficulty: 'hard' } });
  assert.equal((await archive.readArchive()).progress.notes, 2);
  const selection = { title: 'istina', pins: ['istina'] };
  await archive.saveShowcase(selection);
  storage.set('player_key', guest);
  for (let i = 0; i < 97; i++) stats.saveGameStats(true, 3, 'hard', 'A');
  assert.equal(stats.loadHistory().length, 80);
  assert.equal(stats.loadHistory().find(row => row.targetName === '真理'), undefined);
  const before = await archive.readArchive();
  assert.equal(before.unlocks.volume, undefined);
  assert.equal(before.ticket.byMode.single, 99);
  assert.equal(before.unlocks.istina.earned.at, 1000);
  assert.deepEqual(before.showcase, selection);
  stats.saveGameStats(true, 3, 'hard', 'A');
  assert.ok((await archive.readArchive()).unlocks.volume);
  assert.equal(calls.length, 0);
  storage.set('player_key', 'p_different');
  const empty = await archive.readArchive();
  assert.deepEqual(empty.unlocks, {});
  assert.deepEqual(empty.showcase, { title: null, pins: [] });
  await assert.rejects(archive.saveShowcase(selection));
  storage.set('player_key', guest);
  assert.deepEqual((await archive.readArchive()).showcase, selection);
});

test('未登录的人机和海龟汤成就只留在本机。切换账号或旧响应晚到均不弹出过期奖励', async () => {
  stats.saveTurtleStats(true, 2, 1, 'hard', 'A');
  stats.saveBotStats(true, 7, 'nightmare', 'B');
  const own = await archive.readArchive();
  assert.ok(own.unlocks.brief.gilded);
  assert.ok(own.unlocks.nightmare);
  assert.deepEqual(stats.loadHistory(), []);
  assert.equal(calls.length, 0);
  auth.setToken('a');
  const fact = { ...single(2000), mode: 'single' };
  const late = archive.beginSettlement(fact);
  const current = archive.beginSettlement(fact);
  late({ rewards: { earned: ['istina'], gilded: [] } });
  assert.equal(archive.getNotice(), null);
  auth.setToken('b');
  current({ rewards: { earned: ['first'], gilded: [] } });
  assert.equal(archive.getNotice(), null);
  handler = () => Response.json({ error: 'expired' }, { status: 401 });
  await assert.rejects(archive.readArchive(), { name: 'AuthError' });
});

test('破损游客档案不覆盖，接口返回残缺数据时不把账号当作游客', async () => {
  const broken = '{"ledger":{"version":1,"counts":{},"unlocks":{"first":{}},"names":[]}}';
  storage.set(archive.GUEST_PREFIX, broken);
  await assert.rejects(archive.readArchive(), /Invalid archive/);
  stats.saveGameStats(true, 4, 'hard', 'A');
  assert.equal(storage.get(archive.GUEST_PREFIX), broken);
  auth.setToken('test');
  handler = () => ({ ticket: { byMode: {} }, progress: {}, unlocks: {}, showcase: { pins: ['first'], title: null } });
  await assert.rejects(archive.readArchive(), /Incomplete archive/);
});
