// 真实本机前端 + 临时后端，阻断外部请求和特定回包。默认脚本另起进程，限流计数独立。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { loadCharacters, pickDailyTarget } from '../server/characters.js';
import {
  BACKEND_PORT, FRONTEND_ORIGIN, WAIT_TIMEOUT, makeDbPath, startBackend, waitForBackend,
  startStaticServer, requireBuild, killBackend, cleanupDb,
} from './helpers.mjs';

const dbPath = makeDbPath('daily-recovery');
const api = 'http://localhost:' + BACKEND_PORT;
const url = FRONTEND_ORIGIN + '/daily';
const search = 'input.game-search-input';
const first = '.search-dropdown button:first-child b';
let server, browser, site, answer;

before(async () => {
  assert.ok(requireBuild());
  loadCharacters();
  answer = pickDailyTarget('hard').name;
  server = startBackend({ dbPath });
  await waitForBackend();
  site = await startStaticServer();
  browser = await (process.argv.includes('--webkit') ? webkit : chromium).launch();
});
after(async () => {
  await browser?.close();
  site?.close();
  await killBackend(server);
  await cleanupDb(dbPath);
});

async function fresh(t) {
  const ctx = await browser.newContext({ locale: 'zh-CN', reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(WAIT_TIMEOUT);
  await ctx.route('**/*', route => [api, FRONTEND_ORIGIN].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  return ctx;
}

test('输入框更改后立即回车按当前查询提交，兼容拼音、选中项和输入法', async t => {
  const ctx = await fresh(t);
  const page = await ctx.newPage();
  await page.goto(url);
  const input = page.locator(search);
  const sent = [];
  await page.route('**/api/daily/guess', route => {
    sent.push(route.request().postDataJSON().name);
    return route.abort();
  });
  const submit = async () => {
    await Promise.all([page.waitForRequest(r => r.url() === api + '/api/daily/guess' && r.method() === 'POST'),
      input.press('Enter')]);
    await page.getByRole('main').getByRole('alert').waitFor();
  };

  await input.fill('阿');
  await page.waitForFunction(sel => document.querySelector(sel)?.textContent === '阿', first);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.fill('阿米娅');
  await submit();
  assert.deepEqual(sent, ['阿米娅']);
  await page.reload();
  await input.fill('阿');
  await page.locator(first).waitFor();
  await input.fill('amiya');
  await submit();
  assert.equal(sent[1], '阿米娅');

  await page.reload();
  await input.fill('阿');
  await page.locator(first).waitFor();
  await input.dispatchEvent('compositionstart');
  await input.press('Enter');
  await input.dispatchEvent('compositionend');
  assert.equal(await input.inputValue(), '阿');
  const name = await page.locator('.search-dropdown button b').nth(1).innerText();
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await submit();
  assert.deepEqual(sent, ['阿米娅', '阿米娅', name]);
});

test('方向键选择长列表时，首尾候选可见、突出显示且输入框保留焦点', async t => {
  const ctx = await fresh(t);
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 390, height: 635 });
  await page.goto(url);
  const input = page.locator(search);
  await input.fill('a');
  const list = page.locator('.search-dropdown');
  const options = list.locator('button');
  await options.last().waitFor();
  const count = await options.count();
  assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight), '须覆盖可滚动的候选列表');
  // 模拟在列表出现的第一帧就按键。按缩放中的坐标滚动，展开后末项会被页脚挡住。
  await list.evaluate(el => {
    for (const animation of el.getAnimations()) {
      animation.pause();
      animation.currentTime = 0;
    }
  });
  for (const [key, steps, index] of [['ArrowDown', count, count - 1], ['ArrowUp', count - 1, 0]]) {
    for (let i = 0; i < steps; i++) await input.press(key);
    await list.evaluate(async el => {
      for (const animation of el.getAnimations()) animation.finish();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    // 滚动后静止光标落在别的行，触屏滑动也可能产生兼容的鼠标事件。
    const other = options.nth(index === 0 ? 1 : index - 1);
    await other.dispatchEvent('mousemove', { movementX: 0, movementY: 0 });
    await other.dispatchEvent('pointermove', { pointerType: 'touch', movementY: 6 });
    await other.dispatchEvent('pointermove', { pointerType: 'mouse', movementX: 0, movementY: 0 });
    const option = options.nth(index);
    const readSelection = () => option.evaluate(el => {
      const parent = el.parentElement;
      const box = el.getBoundingClientRect();
      const frame = parent.getBoundingClientRect();
      const main = el.closest('main').getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        active: el.classList.contains('active'),
        visible: box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1 &&
          box.top >= main.top - 1 && box.bottom <= main.bottom + 1 && box.height >= 44 &&
          el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
        highlighted: style.boxShadow !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)',
        opaque: !getComputedStyle(parent).backgroundColor.startsWith('rgba('),
        focused: document.activeElement?.classList.contains('game-search-input'),
      };
    });
    const expectedState = { active: true, visible: true, highlighted: true, opaque: true, focused: true };
    assert.deepEqual(await readSelection(), expectedState);
    if (index === count - 1) {
      // 旋转屏幕或可用高度缩小后，不需要再按一次方向键才能看见已选项。
      for (const [width, height] of [[844, 390], [390, 350], [390, 635]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.deepEqual(await readSelection(), expectedState, `切换至 ${width}×${height} 后末项仍应可见`);
      }
    }
  }
  // 真实移动鼠标仍然可以选择其他项。
  await options.nth(1).dispatchEvent('pointermove', { pointerType: 'mouse', movementY: 5 });
  await list.locator('button:nth-child(2).active').waitFor();
  // 手动翻到底再换查询，回车将选第一项，因此第一项必须重新可见。
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await list.evaluate(el => el.scrollTop > 0));
  await input.fill('s');
  assert.equal(await list.locator('.active').count(), 0);
  assert.equal(await list.evaluate(el => el.scrollTop), 0);
  const last = options.last();
  const expected = await last.locator('b').innerText();
  const nextCount = await options.count();
  for (let i = 0; i < nextCount; i++) await input.press('ArrowDown');
  await options.first().dispatchEvent('mousemove', { movementX: 0, movementY: 0 });
  await page.route('**/api/daily/guess', route => route.abort());
  const [request] = await Promise.all([
    page.waitForRequest(r => r.url() === api + '/api/daily/guess' && r.method() === 'POST'),
    input.press('Enter'),
  ]);
  assert.equal(request.postDataJSON().name, expected);
});

for (const giveUp of [false, true]) {
  test((giveUp ? '零猜放弃' : '首次猜中') + '时首次游客丢失整个回包，仍能跨页同步唯一战报', async t => {
    const ctx = await fresh(t);
    const page = await ctx.newPage();
    await page.goto(url);
    await page.locator(search).waitFor();
    // 无 Cookie 环境与独立预览服务一致。用 Node 转发以免 route.fetch 将 Set-Cookie 写入浏览器。
    await ctx.clearCookies();
    let stored;
    await page.route('**/api/daily/guess', async route => {
      const response = await fetch(api + '/api/daily/guess', {
        method: 'POST', body: route.request().postData(),
        headers: { 'Content-Type': 'application/json', Origin: FRONTEND_ORIGIN },
      });
      stored = response.ok && (await response.json()).won === !giveUp;
      await route.abort();
    }, { times: 1 });
    if (giveUp) {
      await page.getByRole('button', { name: '放弃', exact: true }).click();
      await page.getByRole('button', { name: '确认放弃', exact: true }).click();
    } else {
      await page.locator(search).fill(answer);
      await page.locator(search).press('Enter');
    }
    const sync = page.getByRole('button', { name: '同步进度' });
    await sync.waitFor();
    assert.equal(stored, true);
    assert.ok(await page.evaluate(() => !!localStorage.getItem('player_key')), '提交前必须保存游客身份');
    await sync.click();
    const ticket = page.getByTestId('daily-ticket');
    await ticket.waitFor();
    const score = giveUp ? 'X/8' : '1/8';
    assert.ok((await ticket.innerText()).includes(score));
    await page.reload();
    assert.ok((await ticket.innerText()).includes(score));
    assert.equal(await page.locator(search).count(), 0);
  });
}

test('两个新标签页并发首次打开共享同一游客身份，另一页不会再开一局', async t => {
  const ctx = await fresh(t);
  const pages = await Promise.all([ctx.newPage(), ctx.newPage()]);
  await Promise.all(pages.map(async p => {
    await p.goto(url);
    await p.locator(search).waitFor();
    assert.ok(await p.evaluate(() => !!localStorage.getItem('player_key')));
  }));
  await ctx.clearCookies();
  for (const p of pages) {
    await p.locator(search).fill(answer);
    await p.locator(search).press('Enter');
    await p.getByTestId('daily-report').waitFor();
    assert.ok((await p.getByTestId('daily-ticket').innerText()).includes('1/8'));
  }
});

test('没有本地标识时只用已有 Cookie 恢复，不覆盖游客身份', async t => {
  const ctx = await fresh(t);
  await ctx.addCookies([{ name: 'player_key', value: 'p_cookie_fixture', url: api, httpOnly: true }]);
  const page = await ctx.newPage();
  await page.goto(url);
  await page.locator(search).fill(answer);
  await page.locator(search).press('Enter');
  await page.getByTestId('daily-report').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('player_key')), null);
  await page.reload();
  assert.ok((await page.getByTestId('daily-ticket').innerText()).includes('1/8'));
});

test('本地存储和 Cookie 同时不可用时不消耗游客机会', async t => {
  const ctx = await fresh(t);
  await ctx.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'player_key') throw new Error('storage disabled');
      original.call(this, key, value);
    };
  });
  const page = await ctx.newPage();
  let reads = 0;
  await page.route('**/api/daily/status', async route => {
    reads++;
    const response = await fetch(api + '/api/daily/status', { headers: { Origin: FRONTEND_ORIGIN } });
    assert.equal(response.status, 200);
    await route.fulfill({ json: await response.json() });
  });
  await page.goto(url);
  await page.getByText(/请允许此站点使用本地存储/).waitFor();
  assert.equal(reads, 2);
  assert.equal(await page.locator(search).count(), 0);
});

test('新前端仍可使用旧后端首次提交签发的游客标识', async t => {
  const ctx = await fresh(t);
  const page = await ctx.newPage();
  await page.route('**/api/daily/status', route => route.fulfill({
    json: { date: new Date().toISOString().slice(0, 10), played: false },
  }), { times: 1 });
  await page.goto(url);
  await page.locator(search).fill(answer);
  await page.locator(search).press('Enter');
  await page.getByTestId('daily-report').waitFor();
  await ctx.clearCookies();
  await page.reload();
  assert.ok((await page.getByTestId('daily-ticket').innerText()).includes('1/8'));
});
