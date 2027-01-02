// 只连临时测试后端和本地静态导出，战绩均为合成数据。
import assert from 'node:assert/strict';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { chromium, webkit } from 'playwright';
import { loadCharacters, pickDailyTarget } from '../server/characters.js';
import {
  BACKEND_PORT, FRONTEND_ORIGIN, WAIT_TIMEOUT, makeDbPath, startBackend, waitForBackend, startStaticServer,
  requireBuild, killBackend, cleanupDb,
} from './helpers.mjs';

assert.ok(requireBuild());
const dbPath = makeDbPath('achievements');
const server = startBackend({ dbPath });
const capture = process.env.WEBAG_CAPTURE_DIR;
const api = 'http://localhost:' + BACKEND_PORT;
const path = FRONTEND_ORIGIN + '/achievements';
const useWebKit = process.argv.includes('--webkit');
const errors = [];
let browser, site;

async function pageFor({ user, locale = 'zh-CN', theme = 'blast', width = 1366 } = {}) {
  const context = await browser.newContext({ locale, reducedMotion: 'reduce',
    viewport: { width, height: width < 520 ? 844 : 940 }, hasTouch: width < 520 });
  await context.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    return [api, FRONTEND_ORIGIN].includes(origin) ? route.continue() : route.abort();
  });
  await context.addInitScript(({ user, locale, theme }) => {
    localStorage.setItem('ui-theme', theme);
    localStorage.setItem('ui-locale', locale);
    if (user) {
      const { token, player_key, ...profile } = user;
      localStorage.setItem('arknights-auth-token', token);
      localStorage.setItem('arknights-auth-user', JSON.stringify(profile));
      localStorage.setItem('player_key', player_key);
    }
  }, { user, locale, theme });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(WAIT_TIMEOUT);
  return page;
}

async function inspect(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
  });
  const issues = await page.evaluate(() => {
    const elements = document.querySelectorAll('main, main section, main button, main [role=group], dialog[open]');
    return [...elements].filter(el => el.scrollWidth > el.clientWidth + 2)
      .map(el => [el.tagName, el.className, el.scrollWidth, el.clientWidth]);
  });
  if (capture) await page.screenshot({ path: join(capture, name + '.png'), animations: 'disabled' });
  assert.deepEqual(issues, [], name + ' 横向溢出 ' + JSON.stringify(issues));
}

const tile = (page, id) => page.locator('button[data-id="' + id + '"]');
const count = page => page.getByTestId('earned-total').innerText();
async function equip(page, id, title = false) {
  await tile(page, id).click();
  const detail = page.getByTestId('badge-detail');
  await detail.waitFor();
  for (const key of title ? ['equip-title', 'pin-medal'] : ['pin-medal']) {
    await detail.getByTestId(key).click();
    await detail.locator('[data-testid="' + key + '"][aria-pressed="true"]').waitFor();
  }
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'detached' });
}
async function png(page, name) {
  await page.getByTestId('share-tab').click();
  await page.getByTestId('download-card').waitFor();
  await inspect(page, name + '-preview');
  const downloaded = page.waitForEvent('download');
  await page.getByTestId('download-card').click();
  const download = await downloaded;
  assert.equal(download.suggestedFilename(), 'webag-ticket.png');
  const file = await download.path();
  const { width, height, format } = await sharp(file).metadata();
  assert.deepEqual([width, height, format], [1440, 720, 'png']);
  if (capture) await download.saveAs(join(capture, name + '.png'));
  await page.getByTestId('album-tab').click();
}

async function send(route, token, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(api + route, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

try {
  await waitForBackend();
  site = await startStaticServer();
  const db = new Database(dbPath, { fileMustExist: true });
  const email = 'archive@example.test';
  const password = 'Local-only-fixture';
  const pk = 'p_test_achievement_01';
  try {
    db.prepare(`INSERT INTO users(username,email,password_hash,player_key,nickname,email_verified_at)
      VALUES (?,?,?,?,?,datetime('now'))`).run('Fixture1', email, bcrypt.hashSync(password, 4), pk, '雪原调查员');
    const add = db.prepare(`INSERT INTO games(player_key,user_id,mode,won,guess_count,difficulty,target_name,timestamp,daily_date)
      VALUES (?,1,?,1,?,?,?,?,?)`);
    for (let i = 0; i < 90; i++) {
      add.run(pk, 'single', i === 0 ? 8 : 3 + i % 4, 'hard', i === 1 ? '真理' : '陈', new Date(1720000000000 + i * 1000).toISOString(), null);
    }
    for (let i = 0; i < 7; i++) {
      const date = new Date(1767225600000 + i * 86400000).toISOString();
      add.run(pk, 'daily', 4, 'hard', '谜底不可见', date, date.slice(0, 10));
    }
  } finally { db.close(); }
  const login = await send('/api/login', null, { email, password });
  assert.equal(login.status, 200);
  const user = login.data;
  const token = user.token;
  const endpoint = '/api/achievements';
  assert.equal((await send(endpoint)).status, 401);
  assert.equal((await send(endpoint, token, { title: 'bullseye', pins: [] }, 'PATCH')).status, 400);
  assert.equal((await send(endpoint, token, { title: null, pins: [], userId: 2 }, 'PATCH')).status, 400);
  const initial = (await send(endpoint, token)).data;
  const me = (await send('/api/me', token)).data;
  assert.deepEqual(initial.ticket.byMode, me.stats.byMode);
  assert.equal(initial.ticket.wins, me.stats.wins);
  assert.deepEqual(initial.ticket.byMode, { single: 90, multi: 0, daily: 7 });
  assert.equal(initial.ticket.wins, 97);
  assert.match(initial.ticket.registered, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(initial.unlocks.last && initial.unlocks.istina && initial.unlocks.week.gilded);
  assert.doesNotMatch(JSON.stringify(initial), /谜底不可见|雪原调查员|targetName|opponentName|player_key|guess_log/);
  const saved = await send('/api/save-game', token, {
    mode: 'bot', won: true, guessCount: 6, difficulty: 'nightmare', targetName: '陈',
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.rewards.earned, ['circuit', 'nightmare', 'paths']);
  console.log('✔ 仅本人读取档案，拒绝伪造设置，回填第 80 条以前的战绩，结算只通知当局新成就');
  browser = await (useWebKit ? webkit : chromium).launch();
  const desktop = await pageFor({ user });
  const art = [];
  desktop.on('response', response => {
    if (response.url().includes('/achievements/') && response.ok()) art.push(response.url());
  });
  await desktop.goto(path);
  await tile(desktop, 'first').waitFor();
  assert.equal(await desktop.locator('[data-id]').count(), 36);
  assert.equal(Number(await count(desktop)), Object.keys(initial.unlocks).length + 3);
  assert.equal(await desktop.getByTestId('game-total').innerText(), '97');
  assert.equal(art.some(s => s.endsWith('-large.webp')), false);
  await desktop.locator('[data-testid="rank"]:text-is("#1")').waitFor();
  await desktop.getByTestId('board').selectOption('daily');
  await desktop.getByText('未入前百').waitFor();
  await desktop.getByTestId('board').selectOption('bot');
  await desktop.locator('[data-testid="rank"]:text-is("#1")').waitFor();
  await equip(desktop, 'istina', true);
  await equip(desktop, 'week');
  await equip(desktop, 'run');
  await tile(desktop, 'first').click();
  assert.equal(await desktop.getByTestId('pin-medal').isDisabled(), true);
  await desktop.keyboard.press('Escape');
  await desktop.reload();
  await desktop.locator('[data-pin="istina"]').waitFor();
  assert.match(await desktop.getByTestId('current-title').innerText(), /真理的同桌/);
  assert.equal(await desktop.getByTestId('board').inputValue(), 'bot');
  assert.equal(await desktop.locator('[data-badge="secret"]').count(), 2);
  assert.equal(await desktop.locator('[data-pin="week"] [data-badge="week-gold"]').count(), 1);
  assert.ok(art.some(s => s.endsWith('-small.webp')));
  assert.ok(art.some(s => s.endsWith('-large.webp')));
  assert.ok(!art.some(s => /istina\.webp|qr\.svg/.test(s)));
  await inspect(desktop, 'archive-desktop');
  await png(desktop, 'archive-card');
  await desktop.locator('[data-pin="week"]').click();
  const detail = desktop.getByTestId('badge-detail');
  await detail.getByText('获得镀层').waitFor();
  assert.doesNotMatch(await detail.innerText(), /谜底不可见/);
  await inspect(desktop, 'archive-detail');
  await desktop.keyboard.press('Escape');
  await desktop.getByTestId('status-filter').selectOption('gild');
  assert.equal(await desktop.locator('[data-id]').count(), 6);
  await desktop.locator('button[data-view="pairs"]').click();
  assert.equal(await desktop.locator('button[data-id] [data-badge$="-gold"]').count(), 6);
  await inspect(desktop, 'archive-pairs');
  await desktop.locator('button[data-view="goals"]').click();
  await desktop.getByTestId('group-filter').selectOption('turtle');
  assert.equal(await desktop.locator('[data-id]').count(), 1);
  await desktop.goto(FRONTEND_ORIGIN + '/profile');
  await desktop.getByTestId('profile-showcase').getByText('真理的同桌').waitFor();
  assert.equal(await desktop.getByTestId('profile-showcase').locator('[data-badge]').count(), 3);
  assert.equal(await desktop.getByTestId('board').inputValue(), 'bot');
  await desktop.getByTestId('board').selectOption('single');
  await inspect(desktop, 'archive-profile');
  await desktop.route('**/api/leaderboard?*', route => route.abort());
  await desktop.getByTestId('board').selectOption('multi');
  await desktop.getByText('暂不可用').waitFor();
  assert.equal(await desktop.getByTestId('game-total').innerText(), '97');
  await desktop.unroute('**/api/leaderboard?*');
  await desktop.getByTestId('board').selectOption('single');
  console.log('✔ 36 枚勋章、筛选、称号、陈列上限、个人页、镀层详情与 PNG 名片');
  const mobile = await pageFor({ user, width: 390, theme: 'light' });
  await mobile.goto(path);
  await mobile.locator('[data-pin="week"]').waitFor();
  await inspect(mobile, 'archive-mobile');
  await mobile.locator('[data-pin="week"]').click();
  await mobile.getByTestId('pin-medal').click();
  await mobile.locator('[data-pin="week"]').waitFor({ state: 'detached' });
  await mobile.getByRole('button', { name: '关闭', exact: true }).click();
  assert.deepEqual((await send(endpoint, token)).data.showcase.pins, ['istina', 'run']);
  const eng = await pageFor({ user, width: 320, locale: 'en' });
  await eng.goto(path);
  await tile(eng, 'first').waitFor();
  await inspect(eng, 'archive-english');
  await png(eng, 'archive-card-en');
  await tile(eng, 'nightmare').click();
  await eng.getByText(/Nightmare Bot/).last().waitFor();
  await inspect(eng, 'archive-english-detail');
  console.log('✔ 跨浏览器上下文恢复和移除勋章，浅色、深色与英文 320px 窄屏');

  const guest = await pageFor({ width: 375 });
  await guest.goto(path);
  assert.equal(await count(guest), '0');
  assert.doesNotMatch(await tile(guest, 'istina').innerText(), /书页间的星/);
  assert.equal(await guest.getByTestId('board').count(), 0);
  assert.equal(await guest.locator('[data-badge="secret"]').count(), 3);
  await inspect(guest, 'archive-new');
  await guest.route('**/achievements/istina.webp', route => route.abort(), { times: 1 });
  await guest.getByTestId('share-tab').click();
  await guest.getByText('车票生成失败。').getByRole('button').click();
  await guest.getByTestId('download-card').waitFor();
  await guest.getByRole('img', { name: '累计 0 局 · 0 胜' }).waitFor();
  await guest.getByTestId('album-tab').click();
  console.log('✔ 排名断网不影响名片，插画下载失败可重试，零局车票可保存');
  await guest.getByText('解锁第一枚勋章', { exact: false }).click();
  // 难度卡出现时页头可能还在请求游客名。核对响应后再整页跳转，避免中途取消请求。
  const identity = guest.waitForResponse(r => r.url() === api + '/api/guest-identity' && r.request().method() === 'GET');
  await guest.getByTestId('badge-detail').getByRole('link', { name: /前往经典/ }).click();
  await guest.getByTestId('solo-diff-card').first().waitFor();
  const response = await identity;
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['access-control-allow-origin'], FRONTEND_ORIGIN);
  assert.ok((await response.json()).displayName);
  await guest.goto(FRONTEND_ORIGIN + '/daily');
  loadCharacters();
  const answer = pickDailyTarget('hard').name;
  const input = guest.locator('input.game-search-input');
  await input.fill(answer);
  await input.press('Enter');
  await guest.getByTestId('achievement-notice').click();
  await guest.getByTestId('badge-detail').waitFor();
  assert.equal(await count(guest), '3');
  assert.equal(await guest.getByTestId('badge-detail').locator('h2').innerText(), '今日留痕');
  await guest.keyboard.press('Escape');
  await equip(guest, 'dawn', true);
  await guest.goto(FRONTEND_ORIGIN + '/daily');
  await guest.getByTestId('daily-ticket').waitFor();
  assert.equal(await guest.getByTestId('achievement-notice').count(), 0);
  await guest.goto(path);
  await guest.locator('[data-pin="dawn"]').waitFor();
  assert.equal(await count(guest), '3');
  assert.equal(await guest.getByTestId('game-total').innerText(), '1');
  assert.equal((await send(endpoint, token)).data.showcase.title, 'istina');
  await guest.goto(FRONTEND_ORIGIN + '/');
  const entry = guest.locator('.home-hero a[href="/achievements"]');
  assert.match(await entry.innerText(), /成就/);
  assert.ok(await entry.evaluate(link => {
    const { top, bottom, height } = link.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight && height >= 44;
  }), '首页首屏应有可直接点击的成就入口');
  await entry.click();
  await guest.getByTestId('player-card').waitFor();
  await guest.goto(FRONTEND_ORIGIN + '/stats');
  await guest.locator('a[href="/achievements"]').click();
  await guest.getByTestId('player-card').waitFor();
  assert.deepEqual(errors, []);
  console.log('✔ 真实游客每日首猜、低干扰提示、恢复不重发、账号隔离、首页及统计入口');
} finally {
  await browser?.close();
  site?.close();
  await killBackend(server);
  await cleanupDb(dbPath);
}
