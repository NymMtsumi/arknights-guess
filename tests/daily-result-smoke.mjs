// 测试真实静态导出与临时后端。外部请求全部拦截，测试库中只有合成战绩。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { chromium, webkit } from 'playwright';
import { loadCharacters, pickDailyTarget } from '../server/characters.js';
import { getAllCharacters } from '../server/game-engine.js';
import {
  BACKEND_PORT, FRONTEND_ORIGIN, WAIT_TIMEOUT, makeDbPath, startBackend, waitForBackend, startStaticServer,
  requireBuild, killBackend, cleanupDb,
} from './helpers.mjs';

assert.ok(requireBuild());
loadCharacters();
const answer = pickDailyTarget('hard').name;
const misses = getAllCharacters().filter(c => c.name !== answer).slice(0, 8);
const date = new Date().toISOString().slice(0, 10);
const dbPath = makeDbPath('daily-result');
const server = startBackend({ dbPath });
const capture = process.env.WEBAG_CAPTURE_DIR;
const useWebKit = process.argv.includes('--webkit');
const api = 'http://localhost:' + BACKEND_PORT;
const url = FRONTEND_ORIGIN + '/daily';
const pk = 'p_12345678901234567890';
const errors = [];
let browser, site;

async function pageFor(key, width, locale = 'zh-CN', theme = 'blast') {
  const context = await browser.newContext({
    locale, viewport: { width, height: width < 500 ? 844 : 900 }, reducedMotion: 'reduce',
    permissions: useWebKit ? [] : ['clipboard-read', 'clipboard-write'],
  });
  await context.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    if ([api, FRONTEND_ORIGIN].includes(origin)) return route.continue();
    return route.abort();
  });
  await context.addInitScript(({ key, locale, theme }) => {
    localStorage.setItem('ui-theme', theme);
    localStorage.setItem('ui-locale', locale);
    if (key) localStorage.setItem('player_key', key);
  }, { key, locale, theme });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(WAIT_TIMEOUT);
  return page;
}

async function captureScreen(page, name) {
  await page.evaluate(() => document.fonts.ready);
  const mood = { 'daily-start': 'curious', 'daily-desktop': 'win', 'daily-rest': 'rest', 'daily-miss': 'encourage' }[name];
  if (mood) {
    const size = await page.locator('main h1').evaluate(async (heading, asset) => {
      const css = getComputedStyle(heading.closest('[data-mood]') || heading.parentElement, '::after');
      const src = css.backgroundImage.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
      if (!src || new URL(src).pathname !== '/daily/' + asset + '.webp') return 0;
      const img = new Image();
      img.src = src;
      await img.decode();
      return img.naturalWidth;
    }, mood);
    assert.ok(size > 0, '缺少每日插画 ' + mood);
  }
  const overflow = await page.evaluate(() =>
    ['html', 'main', 'article', 'ol', '[data-testid="daily-ticket"]'].filter(selector => {
      const node = document.querySelector(selector);
      return node && node.scrollWidth > node.clientWidth + 1;
    }));
  assert.deepEqual(overflow, [], '页面横向溢出 ' + name);
  if (capture) await page.screenshot({ path: join(capture, name + '.png'), animations: 'disabled' });
}

async function guess(page, name) {
  const input = page.locator('input.game-search-input');
  await input.fill(name);
  await input.press('Enter');
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true });
}

try {
  await waitForBackend();
  site = await startStaticServer();
  const db = new Database(dbPath, { fileMustExist: true });
  try {
    const seed = db.prepare("INSERT INTO games(player_key,mode,daily_date,won,guess_count,difficulty) VALUES (?,'daily',?, ?,?,'hard')");
    for (const n of [6, 5, 3, 2, 1]) {
      const day = new Date(Date.parse(date) - 86400000 * n).toISOString().slice(0, 10);
      seed.run(pk, day, n === 3 ? 0 : 1, n === 3 ? 8 : 3);
    }
  } finally { db.close(); }

  browser = await (useWebKit ? webkit : chromium).launch({ headless: true });
  const page = await pageFor(pk, 1280);
  const earlyRoutes = [];
  page.on('request', request => {
    const dest = new URL(request.url());
    if (dest.origin === FRONTEND_ORIGIN && /^\/(game|leaderboard)(\/|$)/.test(dest.pathname)) {
      earlyRoutes.push(dest.pathname);
    }
  });
  await page.goto(url + '?ref=private#private');
  await page.getByText('连续参与 3 天').waitFor();
  await captureScreen(page, 'daily-start');
  for (const [i, char] of misses.slice(0, 3).entries()) {
    await guess(page, char.name);
    await page.locator('table.game-table tbody tr').nth(i).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('game-search-input')), true);
    if (i === 0) await page.reload();
  }
  await guess(page, answer);
  const result = page.getByTestId('daily-report');
  await result.waitFor();
  assert.ok((await result.innerText()).includes(answer));
  await page.getByText('连续参与 4 天').waitFor();
  assert.equal(await page.locator('ol [data-mark]').count(), 7);
  const ticket = page.getByTestId('daily-ticket');
  const rows = await ticket.locator('[data-row]').evaluateAll(nodes => nodes.map(node => node.dataset.row));
  assert.equal(rows.length, 4);
  assert.equal(rows.at(-1), '22222222');
  assert.ok(!(await ticket.innerText()).includes(answer));
  await result.locator('[data-mood="win"]').waitFor();
  await captureScreen(page, 'daily-desktop');
  await page.locator('summary').click();
  assert.equal(await page.locator('table.game-table tbody tr').count(), 4);
  // WebKit 自动化没有 clipboard-read 授权。仅在该引擎捕获 writeText 的输入。
  if (useWebKit) await page.evaluate(() => {
    let copied;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { copied = text; }, readText: async () => copied,
    } });
  });
  await button(page, '复制战报').click();
  await page.getByText(/战报已复制/).waitFor();
  const text = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n');
  const colors = rows.map(row => [...row].map(c => ['⬛', '🟨', '🟩'][c]).join(''));
  assert.deepEqual(text.split('\n'), ['理一把 · 每日挑战 · ' + date, '4/8', ...colors, url]);
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, '保存图片').click()]);
  assert.equal(download.suggestedFilename(), 'daily-' + date + '.png');
  const png = await readFile(await download.path());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 900);
  // 图片缺失也会成功下载，另查右侧插画是否同时出现深浅色块。
  const contrast = await page.evaluate(async image => {
    const art = new Image();
    art.src = 'data:image/png;base64,' + image;
    await art.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(art, 540, 20, 310, 310, 0, 0, 32, 32);
    const red = ctx.getImageData(0, 0, 32, 32).data.filter((_, i) => i % 4 === 0);
    return Math.max(...red) - Math.min(...red);
  }, png.toString('base64'));
  assert.ok(contrast > 140, '导出的 PNG 应包含真理插画');
  if (capture) await download.saveAs(join(capture, 'daily-share.png'));
  console.log('✔ 真实结算、七天足迹、当局复盘、无剧透文本及 PNG 下载');

  await page.reload();
  await ticket.waitFor();
  assert.deepEqual(await ticket.locator('[data-row]').evaluateAll(nodes => nodes.map(n => n.dataset.row)), rows);
  await page.setViewportSize({ width: 390, height: 844 });
  await captureScreen(page, 'daily-mobile');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await button(page, '复制战报').click();
  assert.equal(await page.locator('textarea').inputValue(), text);
  assert.deepEqual(earlyRoutes, [], '查看、下载和刷新战报时无需提前加载排行或经典模式');
  await page.getByRole('link', { name: '每日排行' }).click();
  await page.waitForURL('**/leaderboard?mode=daily');
  await page.locator('[aria-selected="true"]').filter({ hasText: '每日' }).waitFor();
  await page.goto(url);
  await page.getByRole('link', { name: /去经典模式练习/ }).click();
  await page.getByTestId('solo-diff-card').first().waitFor();
  console.log('✔ 刷新还原、手机布局、手动复制、进入每日排行和经典模式');

  await page.context().close();
  const en = await pageFor(pk, 1280, 'en', 'light');
  await en.goto(url);
  await button(en, 'Copy result').waitFor();
  await captureScreen(en, 'daily-en');
  await en.setViewportSize({ width: 320, height: 690 });
  await captureScreen(en, 'daily-small');
  console.log('✔ 英语浅色版及 320px 窄屏');

  await en.context().close();
  const offline = await pageFor('', 390);
  await offline.goto(url);
  await offline.locator('input.game-search-input').waitFor();
  await offline.getByText('从今天开始').waitFor();
  await captureScreen(offline, 'daily-first');
  await guess(offline, misses[0].name);
  await offline.locator('table.game-table').waitFor();
  await captureScreen(offline, 'daily-playing');
  await button(offline, '放弃').click();
  await button(offline, '取消').click();
  await offline.route('**/api/daily/guess', route => route.abort(), { times: 1 });
  await button(offline, '放弃').click();
  await button(offline, '确认放弃').click();
  await offline.getByRole('main').getByRole('alert').waitFor();
  assert.equal(await offline.getByTestId('daily-report').count(), 0);
  await button(offline, '同步进度').click();
  await offline.locator('table.game-table tbody tr').waitFor();
  await button(offline, '放弃').click();
  await button(offline, '确认放弃').click();
  await offline.getByText('连续参与 1 天').waitFor();
  assert.equal(await offline.locator('[data-row]').count(), 1);
  await offline.reload();
  await offline.getByText('X/8').waitFor();
  console.log('✔ 首次游客、取消放弃、断网不误判、恢复棋盘后确认放弃');

  await offline.context().close();
  const rollover = await pageFor('p_2222222222222222', 360);
  await rollover.goto(url);
  await rollover.route('**/api/daily/guess', async route => {
    const data = route.request().postDataJSON();
    assert.equal(data.date, date);
    await route.continue({ postData: JSON.stringify({ ...data, date: '2000-01-01' }) });
  }, { times: 1 });
  await guess(rollover, answer);
  await button(rollover, '开始新一题').click();
  await rollover.locator('input.game-search-input').waitFor();
  assert.equal(await rollover.getByTestId('daily-report').count(), 0);
  await button(rollover, '放弃').click();
  await button(rollover, '确认放弃').click();
  await rollover.getByTestId('daily-report').waitFor();
  await rollover.getByText('连续参与 0 天').waitFor();
  assert.equal(await rollover.locator('[data-mark="skipped"]').count(), 1);
  assert.equal(await rollover.locator('[data-row]').count(), 0);
  console.log('✔ 旧页面不消耗机会、零猜放弃不计连续参与');

  await rollover.locator('[data-mood="rest"]').waitFor();
  await captureScreen(rollover, 'daily-rest');
  await rollover.context().close();
  const full = await pageFor('p_3333333333333333', 375);
  await full.goto(url);
  for (const [i, char] of misses.entries()) {
    await guess(full, char.name);
    if (i < 7) await full.locator('table.game-table tbody tr').nth(i).waitFor();
  }
  await full.getByText('今天没猜中').waitFor();
  assert.equal(await full.locator('[data-row]').count(), 8);
  assert.equal(await full.locator('[data-mark="lost"]').count(), 1);
  await full.locator('[data-mood="encourage"]').waitFor();
  await captureScreen(full, 'daily-miss');
  console.log('✔ 八猜未中显示完整战报，输入过程中保留键盘焦点');

  await full.context().close();
  const lost = await pageFor('p_4444444444444444', 390);
  await lost.goto(url);
  await lost.route('**/api/daily/guess', async route => {
    const response = await route.fetch();
    assert.equal((await response.json()).won, true);
    await route.abort(); // 服务器已保存，客户端没有收到回包
  }, { times: 1 });
  await guess(lost, answer);
  await button(lost, '同步进度').waitFor();
  assert.ok(await lost.locator('input.game-search-input').isDisabled());
  await button(lost, '同步进度').click();
  await lost.getByText('1/8').waitFor();
  assert.equal(await lost.locator('[data-mark="won"]').count(), 1);
  console.log('✔ 服务端已保存但回包丢失时，同步恢复真实结果');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  site?.close();
  await killBackend(server);
  await cleanupDb(dbPath);
}
