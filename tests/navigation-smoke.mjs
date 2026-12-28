// 仅访问本机预构建站点。模拟部分成功、延迟响应和浏览器存储，不写真实账户。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startStaticServer, FRONTEND_ORIGIN, BACKEND_PORT, OUT_DIR, WAIT_TIMEOUT } from './helpers.mjs';

const api = 'http://localhost:' + BACKEND_PORT;
const build = JSON.parse(readFileSync(join(OUT_DIR, 'build.json'), 'utf8'));
const scripts = route => {
  const html = readFileSync(join(OUT_DIR, route + '.html'), 'utf8');
  return [...html.matchAll(/<script[^>]+src="(\/_next\/[^"]+\.js)"/g)].map(m => m[1]);
};
const enemyScripts = scripts('enemy').filter(url => readFileSync(join(OUT_DIR, url), 'utf8').includes('raceRaw'));
assert.ok(enemyScripts.length, '敌方题库探针必须匹配独立路由');
for (const route of ['index', 'game', 'daily', 'multiplayer', 'bot']) {
  assert.ok(!scripts(route).some(url => enemyScripts.includes(url)), route + ' 不应包含敌方题库');
}
const headers = {
  'access-control-allow-origin': FRONTEND_ORIGIN, 'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const errors = [];
const calls = [];
let resolveRanking;
let resolveSlow;
const rankingStarted = new Promise(resolve => { resolveRanking = resolve; });
const releaseRanking = new Promise(resolve => { resolveSlow = resolve; });

async function mock(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (url.origin === FRONTEND_ORIGIN) return route.continue();
  if (url.origin !== api) {
    errors.push('非本机测试后端 ' + url.origin);
    return route.abort();
  }
  if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
  const path = url.pathname;
  calls.push(path);
  let json = {};
  if (path === '/api/version') json = build;
  if (path === '/api/announcements') json = [];
  if (path === '/api/guest-identity') json = { displayName: 'Guest123' };
  if (path === '/api/login') json = {
    username: 'tester', userId: 12, token: 'mock-session', player_key: 'p_account', email_verified: true,
  };
  if (path === '/api/sync') json = { results: ['new', 'bad'] };
  if (path === '/api/leaderboard') {
    const slow = url.searchParams.get('mode') === 'single';
    if (slow) { resolveRanking(); await releaseRanking; }
    json = { leaderboard: [{ rank: 1, username: slow ? 'OLD-ROW' : 'NEW-ROW', wins: 1, totalGames: 1, winRate: 100 }] };
  }
  return route.fulfill({ headers, json });
}
// 在构建后的层叠样式里检查亮、暗两套主题和各模式的实际按钮。
async function checkButtons(page) {
  const samples = await page.evaluate(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    const host = document.createElement('div');
    const button = document.createElement('button');
    button.className = 'btn-p';
    host.append(button);
    document.body.append(host);
    const result = [];
    for (const theme of ['light', 'blast']) {
      root.dataset.theme = theme;
      for (const mode of ['single', 'daily', 'multi', 'party', 'admin']) {
        host.className = mode === 'daily' ? 'view-daily' : mode === 'admin' ? 'ui-admin' : 'page';
        host.dataset.mode = mode;
        const style = getComputedStyle(button);
        result.push([theme, mode, style.color, style.backgroundColor]);
      }
    }
    host.remove();
    root.dataset.theme = previous;
    return result;
  });
  const luminance = color => {
    assert.match(color, /^rgb\(\d+, \d+, \d+\)$/);
    return color.match(/\d+/g).map(v => Number(v) / 255)
      .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((total, v, i) => total + v * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const ratios = samples.map(([theme, mode, color, background]) => {
    const [a, b] = [color, background].map(luminance);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    assert.ok(ratio >= 4.5, [theme, mode, color, background, ratio].join(' '));
    return ratio;
  });
  console.log('✓ 两种主题 × 五种实心按钮，最低对比度', Math.min(...ratios).toFixed(2));
}

const browser = await chromium.launch();
let server;
try {
  server = await startStaticServer();
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ locale: 'en', viewport: { width, height: 850 } });
    await context.route('**/*', mock);
    const page = await context.newPage();
    page.setDefaultTimeout(WAIT_TIMEOUT);
    page.on('pageerror', e => errors.push(e.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const title = async name => {
      await page.waitForFunction(expected => document.title === expected, name);
      assert.equal(await page.locator('head title').count(), 1);
    };

    await page.goto(FRONTEND_ORIGIN);
    await title('Arknights Operator Quiz · LiYiBa');
    if (width === 1280) await checkButtons(page);
    for (const path of ['/bot', '/turtle', '/enemy']) {
      const link = page.locator('nav a[href="' + path + '"]');
      await link.scrollIntoViewIfNeeded();
      const box = await link.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, path);
    }
    await button('Switch language').click();
    await title('明日方舟干员猜谜 · 理一把');
    await button('Switch language').click();
    await title('Arknights Operator Quiz · LiYiBa');
    await page.locator('a[href="/enemy"]').click();
    await title('Guess the Enemy · LiYiBa');
    await page.locator('.seg button').first().click();
    await title('Classic Mode · LiYiBa');
    await page.locator('.seg button').nth(1).click();
    await title('Guess the Enemy · LiYiBa');
    await page.getByTestId('solo-diff-card').first().click();
    await button('Give Up').click();
    const dialog = page.locator('.end-dlg');
    await dialog.waitFor();
    const meta = await dialog.locator('.mchip').allTextContents();
    assert.ok(meta.length && !meta.join('').includes('★'));
    assert.equal(await dialog.locator('.streak-badge').count(), 0);
    await button('Play Again').click();
    await button('Give Up').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('arknights-guess-history')), null);
    console.log('✓', width, '中英文标题、三条直达链接、独立题库、敌方结算及重玩');

    if (width === 390) {
      await page.goto(FRONTEND_ORIGIN + '/leaderboard');
      await Promise.race([rankingStarted, page.waitForTimeout(5000).then(() => { throw new Error('未发起首个查询'); })]);
      await page.getByRole('tab', { name: 'Multi', exact: true }).click();
      await page.getByText('NEW-ROW').waitFor();
      resolveSlow();
      await page.waitForLoadState('networkidle');
      assert.equal(await page.getByText('OLD-ROW').count(), 0);
      assert.equal(await page.getByText('NEW-ROW').count(), 1);
      console.log('✓ 快速切榜后旧响应无法覆盖新榜单');
    } else {
      await page.goto(FRONTEND_ORIGIN);
      await button('Guest123').waitFor();
      await page.evaluate(() => {
        localStorage.setItem('arknights-guess-history', JSON.stringify([1000, 2000].map(timestamp => ({
          timestamp, won: true, guessCount: 2, targetName: 'A', difficulty: 'hard',
        }))));
      });
      await button('Guest123').click();
      await page.locator('form input').first().fill('tester');
      await page.locator('form input[type=password]').fill('local-test-only');
      await page.locator('form button[type=submit]').click();
      await button('tester').waitFor();
      const records = await page.evaluate(() => JSON.parse(localStorage.getItem('arknights-guess-history')));
      assert.equal(calls.filter(path => path === '/api/sync').length, 1);
      assert.equal(records.length, 2);
      assert.equal(records[0].player_key, 'p_account');
      assert.equal(records[1]._pendingFor, 'p_account');
      console.log('✓ 真实登录弹窗只提交一次，刷新后保留未确认战绩');
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
} finally {
  resolveSlow();
  await browser.close();
  server?.close();
}
