// 用可重复的资源量和动画个数做门槛。时间数据另在固定设备上比较，避免 CI 负载导致误报。
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import {
  FRONTEND_ORIGIN, makeDbPath, requireBuild, startBackend, waitForBackend,
  startStaticServer, killBackend, cleanupDb,
} from './helpers.mjs';

assert.ok(requireBuild());
const db = makeDbPath('render-budget');
const backend = startBackend({ dbPath: db });
const engine = process.argv.includes('--webkit') ? webkit : chromium;
const mobile = { width: 390, height: 844 };
let browser, site;

async function checkPage(path, theme, reduce, fallback = false) {
  const context = await browser.newContext({
    viewport: mobile, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    locale: 'zh-CN', colorScheme: theme === 'blast' ? 'dark' : 'light',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  });
  try {
    const page = await context.newPage();
    const errors = [], blocked = [];
    const loaded = new Map();
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === FRONTEND_ORIGIN && response.ok() && /\.(js|png|webp)$/.test(url.pathname)) {
        loaded.set(url.pathname, response);
      }
    });
    // WebKit 有时不提供 decodedBodySize。对实际请求的同源响应体计数，两种引擎口径一致。
    const size = async paths => {
      let bytes = 0;
      for (const path of paths) {
        assert.ok(loaded.has(path), '缺少实际响应 ' + path);
        bytes += (await loaded.get(path).body()).byteLength;
      }
      return bytes;
    };
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(value => localStorage.setItem('ui-theme', value), theme);
    if (fallback) await page.route('**/icons/optimized/*', route => {
      blocked.push(new URL(route.request().url()).pathname);
      return route.abort();
    });
    const response = await page.goto(FRONTEND_ORIGIN + path, { waitUntil: 'load' });
    assert.equal(response.status(), 200);
    await page.locator('header').first().waitFor();
    await page.waitForFunction(() => performance.getEntriesByType('resource')
      .some(r => r.name.includes('/api/guest-identity')));
    if (path === '/') {
      await page.waitForFunction(() => {
        const art = [...document.querySelectorAll('.menu-grid .artimg')];
        return art.length === 4 && art.every(img => img.complete && img.naturalWidth > 0);
      });
    } else if (path === '/achievements') {
      await page.getByTestId('player-card').waitFor();
      assert.equal(await page.locator('[data-id]').count(), 36);
    } else if (path === '/daily') {
      await page.locator('.game-search-input').fill('zhenli');
      await page.locator('.search-dropdown .opt', { hasText: '真理' }).first().waitFor();
    } else if (path === '/enemy') {
      await page.getByTestId('solo-diff-card').first().click();
      await page.locator('input.search-input').fill('a');
      await page.locator('.sugg .si').first().waitFor();
    } else if (path === '/bot') {
      await page.getByTestId('bot-tier-nightmare').click();
      await page.getByTestId('bot-start').click();
      await page.getByTestId('bot-time').waitFor();
    }
    const status = await page.evaluate(() => {
      const icons = [...document.querySelectorAll('.menu-grid .artimg')].map(img => img.currentSrc);
      const loops = document.getAnimations().filter(a =>
        a.playState === 'running' && a.effect?.getTiming().iterations === Infinity);
      return {
        theme: document.documentElement.dataset.theme,
        loops: loops.map(a => a.animationName || 'animation'),
        icons: icons.map(url => new URL(url).pathname),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    status.bytes = await size(status.icons);
    status.js = await size([...loaded.keys()].filter(f => f.endsWith('.js')));
    assert.equal(status.theme, theme);
    assert.deepEqual(status.loops, [], path + ' 发现持续动画 ' + status.loops.join(', '));
    assert.ok(status.overflow <= 1, path + ' 页面横向溢出');
    if (path === '/' && fallback) {
      assert.equal(new Set(blocked).size, 2);
      for (const id of ['multi', 'party']) assert.ok(status.icons.includes('/icons/menu-' + id + '.png'));
    } else if (path === '/') {
      assert.equal(status.icons.filter(p => p.endsWith('-320.webp')).length, 2);
      assert.ok(status.bytes > 0 && status.bytes < 240 * 1024, '主入口插画总量超过 240 KiB 或未采集');
    }
    const maxKiB = { '/': 768, '/daily': 1040, '/enemy': 1760, '/bot': 1040, '/achievements': 800 }[path];
    assert.ok(status.js > 0 && status.js < maxKiB * 1024, path + ' 脚本解压后字节数 ' + status.js);
    assert.deepEqual(errors, []);
    console.log('PASS', engine.name(), path, theme, reduce ? 'reduce' : 'normal',
      fallback ? 'fallback' : 'standard', 'JS', status.js, 'menu images', status.bytes, 'loops', status.loops.length);
  } finally {
    await context.close();
  }
}

try {
  await waitForBackend();
  site = await startStaticServer();
  browser = await engine.launch();
  await checkPage('/', 'blast', false);
  await checkPage('/', 'light', true);
  await checkPage('/', 'blast', true, true);
  await checkPage('/daily', 'blast', false);
  await checkPage('/daily', 'blast', true);
  await checkPage('/achievements', 'blast', false);
  await checkPage('/enemy', 'light', false);
  await checkPage('/bot', 'blast', true);
} finally {
  await browser?.close();
  site?.close();
  await killBackend(backend);
  await cleanupDb(db);
}
