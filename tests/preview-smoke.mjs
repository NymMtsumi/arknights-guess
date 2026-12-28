// 只允许在本项目的 Pages 预览域名运行。任何正式站连接都使测试失败。
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { previewOrigin } from '../server/services/preview.js';

const site = process.argv[2];
assert.ok(previewOrigin(site), '请输入完整的 Pages 预览站源地址');
const browser = await chromium.launch({
  headless: true,
  proxy: process.env.PREVIEW_TEST_PROXY ? { server: process.env.PREVIEW_TEST_PROXY } : undefined,
});
const base = 'https://ws.arknights-guess.online/preview/';
const socketUrl = base.replace('https:', 'wss:') + 'socket.io/';
const errors = [];
const upgraded = new Set();
const polling = new Set();
const guests = new Set();
async function client(width) {
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  await ctx.route('**/*', route => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith(base)) {
      if (req.headers().authorization) errors.push('unexpected auth');
      if (url.includes('/guest-identity')) guests.add(page);
      if (url.includes('/socket.io/')) polling.add(page);
    } else if (url.startsWith('http') && !url.startsWith(site + '/')) {
      const target = new URL(url);
      if (target.hostname.includes('arknights-guess.online') || /localhost|127\.0\.0\.1/.test(target.hostname)) {
        errors.push('wrong host or path ' + target.host + target.pathname);
        return route.abort();
      }
    }
    return route.continue();
  });
  page.on('websocket', ws => {
    if (!ws.url().startsWith(socketUrl)) errors.push('unexpected socket endpoint');
    else ws.on('framereceived', () => { if (!page.isClosed()) upgraded.add(page); });
  });
  page.on('pageerror', e => errors.push(e.message.slice(0, 100)));
  page.on('response', res => {
    if (res.url().startsWith(base) && res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname);
  });
  await page.goto(site + '/multiplayer', { waitUntil: 'domcontentloaded' });
  await page.getByText(/预览站/).first().waitFor();
  const status = await page.evaluate(async url => (await fetch(url + 'api/health')).json(), base);
  assert.ok(status.ok && status.environment === 'preview');
  await page.locator('select.multi-select').first().selectOption('easy');
  await page.getByText('创建 / 加入房间').click();
  return page;
}

try {
  const [a, b] = await Promise.all([client(1280), client(390)]);
  await a.getByText('创建房间', { exact: true }).click();
  await a.getByText('等待对手加入').waitFor();
  const code = (await a.locator('p').allTextContents()).map(t => t.trim()).find(t => /^\d{4}$/.test(t));
  assert.ok(code);
  await b.locator('input[placeholder="4位数字房间码"]').fill(code);
  await b.getByText('加入房间', { exact: true }).click();
  for (const page of [a,b]) await page.locator('input.game-search-input').waitFor();
  const search = a.locator('input.game-search-input');
  // 选择不在简单题库中的干员，防止首猜命中使回合提前结束。
  const chars = JSON.parse(readFileSync('src/data/characters.json', 'utf8'));
  const { name } = chars.find(c => c.popularity !== 'hot' && c.rarity < 6);
  await search.fill(name);
  await search.press('Enter');
  await a.locator('table.game-table').waitFor();
  await b.getByText('（1次）').first().waitFor();
  for (const page of [a, b]) {
    assert.ok(guests.has(page) && polling.has(page) && upgraded.has(page));
    assert.ok(await page.evaluate(() => document.body.scrollHeight <= innerHeight + 1 &&
      document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors, []);
  console.log('✓ 两个独立游客完成建房、加入、猜测及对手同步，轮询和 WebSocket 均使用 /preview');
} finally {
  if (errors.length) console.error(errors.slice(0, 8));
  await browser.close();
}
