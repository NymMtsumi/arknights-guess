#!/usr/bin/env node
// 单人/每日/排行榜/统计 — UI 级冒烟测试（Playwright 单 BrowserContext）
//
// 覆盖 checklist：
//   s1. 单人 /game：选难度 → 输入真实干员名 → 提交 → 出现 game-table（猜测已登记）
//   s1b. 敌方模式：困难题库大小、搜索、名称与 11 项反馈
//   s2. 每日 /daily：进入即 playing（临时 DB 无记录）→ 猜一个干员 → 出现 game-table
//   s3. 排行榜 /leaderboard：标题 + 五 tab（单人/多人/每日/海龟汤/人机）+ 海龟汤 tab 有难度筛选
//       + 切「每日」后难度筛选隐藏
//   s2b.每日 /daily 刷新页面：猜测记录从服务端 history 重建（不是「记录消失」）
//   s4. 统计 /stats：标题 + 空数据态（临时 DB 无战绩 →「暂无游戏记录」）
//   s5. 每日会话被清扫后不再发放次数（防挂机刷当日排行榜；独立短 TTL 后端）
//
// 目标干员客户端随机、不可预知，故「不追求猜对」，只验证「能玩、有正确反馈」。
// 干员名从 src/data/characters.json 取第一个（与前端 findCharacterByName 同源，必然可命中）。

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ROOT, FRONTEND_ORIGIN, WAIT_TIMEOUT, BACKEND_PORT,
  check, finish, waitFor, sleep, makeDbPath,
  startStaticServer, startBackend, killBackend, waitForBackend, cleanupDb,
  requireBuild, requirePlaywright, newZhContext,
} from './helpers.mjs';

const DB_PATH = makeDbPath('solo');

async function main() {
  if (!requireBuild()) return 1;
  const chromium = await requirePlaywright();
  if (!chromium) return 1;

  // 前端 game-engine 用的干员数据源
  const characters = JSON.parse(await readFile(join(ROOT, 'src', 'data', 'characters.json'), 'utf8'));
  const knownName = characters[0]?.name;
  if (!knownName) {
    console.error('❌ characters.json 为空，无法取测试干员名');
    return 1;
  }
  console.log(`   测试干员名 = ${knownName}`);

  const backend = startBackend({ dbPath: DB_PATH });
  let staticServer = null;
  let browser = null;

  try {
    await waitForBackend();
    staticServer = await startStaticServer();
    browser = await chromium.launch({ headless: true });
    const ctx = await newZhContext(browser);
    const page = await ctx.newPage();

    // ── s1. 单人 /game ──
    console.log('\n[s1] 单人模式');
    await page.goto(`${FRONTEND_ORIGIN}/game`, { waitUntil: 'load' });
    await page.locator('.menu-card', { hasText: '简单' }).first().click({ timeout: WAIT_TIMEOUT });
    const search1 = page.locator('input.game-search-input');
    await search1.waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s1.选难度后进入游戏（搜索框出现）', true);

    await search1.fill(knownName);
    await search1.press('Enter');
    await page.locator('table.game-table').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s1.提交猜测后出现 game-table', true);
    const singleRows = await page.locator('table.game-table tbody tr').count();
    check('s1.猜测登记为 1 行', singleRows >= 1, `rows=${singleRows}`);

    // 敌方模式只依赖前端数据。覆盖选择难度、搜索和完整的反馈行。
    const enemies = JSON.parse(await readFile(join(ROOT, 'src', 'data', 'enemy-characters.json'), 'utf8'));
    await page.goto(`${FRONTEND_ORIGIN}/game`, { waitUntil: 'load' });
    await page.getByRole('button', { name: '敌方猜谜' }).click();
    await page.waitForURL('**/enemy');
    await page.getByRole('heading', { name: '敌方单位猜谜' }).waitFor();
    const hard = page.locator('.menu-card', { hasText: '困难' });
    check('s1b.敌方困难题库包含全部单位', (await hard.innerText()).includes(`${enemies.length} 个全部单位`));
    await hard.click();
    const enemySearch = page.getByPlaceholder('输入敌方单位名称...');
    await enemySearch.fill(enemies[0].name);
    await enemySearch.press('ArrowDown');
    await enemySearch.press('Enter');
    const enemyRow = page.locator('table.enemy tbody tr').first();
    await enemyRow.waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s1b.敌方猜测显示名称和 11 项反馈', await enemyRow.locator('td').count() === 12);

    // ── s2. 每日 /daily ──
    console.log('\n[s2] 每日挑战');
    await page.goto(`${FRONTEND_ORIGIN}/daily`, { waitUntil: 'load' });
    const search2 = page.locator('input.game-search-input');
    await search2.waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s2.进入即 playing（搜索框出现，临时 DB 无记录）', true);

    await search2.fill(knownName);
    await search2.press('Enter');
    await page.locator('table.game-table').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s2.提交猜测后出现 game-table', true);

    // ── s2b. 刷新页面后猜测记录仍在（/api/daily/status 的 history 往返）──
    // 浏览器会用 SameSite=Lax 的 player_key cookie（apiCall 带 credentials:'include'）
    // 认回同一个会话，服务端把 history 回传给 daily-store 重建整张猜测表。
    // 这条链路（服务端 history → 客户端 rebuild）修过一次「中途退出记录消失」，
    // 在这里钉住，免得再退化回去。
    console.log('\n[s2b] 每日刷新后重建猜测表');
    await page.reload({ waitUntil: 'load' });
    let dailyRows = 0;
    try {
      await waitFor(async () => (await page.locator('table.game-table tbody tr').count()) >= 1, { desc: '重建的猜测行' });
      dailyRows = await page.locator('table.game-table tbody tr').count();
    } catch {
      dailyRows = await page.locator('table.game-table tbody tr').count().catch(() => 0);
    }
    check('s2b.刷新后猜测记录被重建（history 往返）', dailyRows >= 1, `rows=${dailyRows}`);

    // ── s3. 排行榜 /leaderboard ──
    console.log('\n[s3] 排行榜');
    await page.goto(`${FRONTEND_ORIGIN}/leaderboard`, { waitUntil: 'load' });
    await page.locator('h1', { hasText: '排行榜' }).waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s3.标题「排行榜」渲染', true);

    const tabs = page.locator('[role="tab"]');
    // ⚠️ 这个数字随排行榜 tab 数增长：海龟汤榜 3 → 4，人机榜 4 → 5。
    //    它不是「随便一个数」—— 改排行榜 MODES（src/app/leaderboard/page.tsx）必须同步这里，
    //    漏改就是一条真实的 gate 失败，而不是可以放过的偶发。
    await waitFor(async () => (await tabs.count()) === 5, { desc: '5 个 tab' });
    check('s3.五 tab（单人/多人/每日/海龟汤/人机对战）存在', true);

    // 海龟汤 tab：走 /api/leaderboard?mode=turtle（不是 daily 那个专用端点），
    // 所以难度筛选条**应当**照常出现，且空数据态正常渲染。
    // 这条同时钉住「mode=turtle 没被服务端白名单回落成 single」——
    // 回落了的话这个 tab 会显示经典单人的数据，而不是空态。
    await page.locator('[role="tab"]', { hasText: '海龟汤' }).click();
    await page.locator('.leaderboard-difficulty-bar').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s3.切「海龟汤」后难度筛选可见（三档难度各一张小榜）', true);
    await page.locator('.leaderboard-empty').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    // ⚠️ 「空态可见」本身是弱断言 —— 上一个 tab 也是空态，这条可能只是没来得及重渲染。
    //    真正有区分度的是「这个 tab 的请求没报错」：数据路径（服务端谓词、难度过滤）
    //    由 tests/turtle-leaderboard-test.mjs 在 API 级覆盖，UI 这层只保证接线通。
    const turtleErr = await page.locator('text=加载失败').count();
    check('s3.海龟汤榜请求无错误态', turtleErr === 0, turtleErr > 0 ? '出现加载失败' : '');

    // 人机榜：数据路径与海龟汤完全同形（/api/leaderboard?mode=bot），但**筛选条的文案**
    // 换成了人机档位（BOT_DIFFICULTIES）。
    // ⚠️ 这里的断言刻意选「按钮文案」而不是「空态可见」：空态在任何一个 tab 上都能过，
    //    分不清是哪个 tab。而 BOT_DIFFICULTIES 若掉回 DIFFICULTIES，tab 正常、请求正常、
    //    筛选也真的在过滤 —— 只有按钮上写的是「困难」而不是「困难人机」。同一个值在 /bot 页
    //    写「困难人机」、在榜上写「困难」，两处说法不一致，肉眼几乎发现不了。
    await page.locator('[role="tab"]', { hasText: '人机对战' }).click();
    await page.locator('.leaderboard-difficulty-bar').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    const tierBtns = page.locator('.leaderboard-difficulty-bar button');
    // 2026-10-18：人机档位从 3 档变 4 档（新增噩梦），筛选条 = 全部 + 4 档 = 5 个按钮
    await waitFor(async () => (await tierBtns.count()) === 5, { desc: '人机榜 5 档筛选（全部 + 四档）' });
    const tierTexts = (await tierBtns.allTextContents()).map((s) => s.trim());
    // ⚠️ detail 恒打印（成功也打），只放中性测量值。「掉回 DIFFICULTIES」的判别式是
    //    文案里没有「人机」二字 —— 那是失败形态，写在 detail 里会让绿的行看着像报错。
    check('s3.人机榜筛选条是人机档位文案（全部 + 四档，切模式重置回「全部」）',
      tierTexts.join('/') === '全部/简单人机/普通人机/困难人机/噩梦人机',
      `实际=${tierTexts.join('/')}`);
    await page.locator('.leaderboard-empty').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    const botErr = await page.locator('text=加载失败').count();
    check('s3.人机榜请求无错误态（mode=bot 没被白名单回落）', botErr === 0, botErr > 0 ? '出现加载失败' : '');

    // 切「每日」→ 难度筛选栏隐藏
    await page.locator('[role="tab"]', { hasText: '每日' }).click();
    await waitFor(async () => (await page.locator('.leaderboard-difficulty-bar').count()) === 0, {
      desc: '每日模式隐藏难度筛选',
    });
    check('s3.切「每日」后难度筛选隐藏', true);
    // 无错误态：错误态用「加载失败」文案（.leaderboard-empty 同时被空数据态复用，不能据此判错）
    const lbErr = await page.locator('text=加载失败').count();
    check('s3.排行榜无错误态（非「加载失败」）', lbErr === 0, lbErr > 0 ? '出现加载失败' : '');
    // 临时 DB 无数据 → 空数据态应正常渲染（fetch 成功返回 0 条）
    await page.locator('.leaderboard-empty').waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s3.空数据态渲染（fetch 成功返回 0 条）', true);

    // ── s4. 统计 /stats ──
    console.log('\n[s4] 统计');
    await page.goto(`${FRONTEND_ORIGIN}/stats`, { waitUntil: 'load' });
    await page.locator('h1', { hasText: '游戏统计' }).waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s4.标题「游戏统计」渲染', true);
    await page.locator('text=暂无游戏记录').first().waitFor({ state: 'visible', timeout: WAIT_TIMEOUT });
    check('s4.空数据态「暂无游戏记录」渲染（临时 DB 无战绩）', true);

    // ── s5. 每日会话被清扫后不再发放次数（防挂机刷当日排行榜）──
    // 单独起一个后端：TTL / 清扫间隔由环境变量覆盖成毫秒级，否则要等满 1 小时。
    // 不设变量时这两个值就是生产值（1 小时 / 5 分钟），线上行为不受影响。
    // 场景：猜 1 次 → 挂机到会话被清扫 → 再猜。
    // 拦不住的话这里会新建会话、次数回满 8 次（未完成的局在 DB 里没有记录可回填）。
    console.log('\n[s5] 每日会话清扫后不再发放次数');
    // 端口从 BACKEND_PORT 推导，不写死：smoke-all.sh / smoke.sh 都用
    // SMOKE_BACKEND_PORT 覆盖主端口，写死会在并行运行时撞车 —— 更糟的是若 3102
    // 恰好被别人的后端占着，waitForBackend 会连上去，那条后端没有短 TTL，
    // 于是「第二次猜测返回 200」被误报成业务失败。
    const TTL_PORT = BACKEND_PORT + 1;
    const TTL_BASE = `http://localhost:${TTL_PORT}`;
    const TTL_DB = makeDbPath('daily-ttl');
    const ttlBackend = startBackend({
      port: TTL_PORT, dbPath: TTL_DB,
      extraEnv: { DAILY_SESSION_TTL_MS: '1500', DAILY_SWEEP_INTERVAL_MS: '300' },
    });
    let ttlPass = false;
    try {
      await waitForBackend(TTL_PORT);
      const pk = `p_smoke_ttl_${Math.random().toString(36).slice(2, 10)}`;
      const guess = (name) => fetch(`${TTL_BASE}/api/daily/guess`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, player_key: pk }),
      }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));

      // 首猜：必须是一次「没猜中」的普通猜测，否则会话直接结算，测不到清扫。
      // 循环在**第一次未命中就 break**，所以 first=null 只可能是 characters[0] 恰为当日
      // 目标（1/432，按 UTC 日确定性 → 命中当天会稳定失败一整天）。
      // 失败信息带上最后一次响应，免得把这种彩票说成「5 个候选全部命中」。
      let first = null;
      let last = null;
      for (const c of characters.slice(0, 5)) {
        last = await guess(c.name);
        if (last.status === 200 && !last.data?.won && !last.data?.lost) { first = last.data; break; }
      }
      check('s5.建立进行中的会话（首猜未命中，剩余 7 次）',
        first?.remainingGuesses === 7,
        first
          ? `remaining=${first.remainingGuesses}`
          : `未取得进行中的会话：最后一次 status=${last?.status} body=${JSON.stringify(last?.data)?.slice(0, 120)}`);

      // 余量按最坏相位算：判定是 `now - lastActiveAt > TTL`（严格大于），
      // 最坏情况是第 5 次 tick 恰好落在 1500ms → 下一次才清扫，即 TTL + 一个间隔 ≈ 1800ms
      // （本机实测 setInterval(300) 平均 311ms）。取 4000ms 留 ≈2.2s 余量，
      // 避免 CI 上同时跑两个后端 + Chromium 时被事件循环阻塞吃掉。
      await sleep(4000);

      const again = await guess(characters[0].name);
      check('s5.清扫后再猜 → 409 且标记 voided（不新建会话）',
        again.status === 409 && again.data?.voided === true,
        `status=${again.status} voided=${again.data?.voided} remaining=${again.data?.remainingGuesses}`);

      const st = await fetch(`${TTL_BASE}/api/daily/status`, { headers: { 'X-Player-Key': pk } })
        .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
      check('s5.status 报 voided 且不报 inProgress（前端据此显示「今日已挑战」）',
        st.data?.voided === true && !st.data?.inProgress,
        `voided=${st.data?.voided} inProgress=${st.data?.inProgress}`);
      ttlPass = true;
    } finally {
      await killBackend(ttlBackend);
      await cleanupDb(TTL_DB);
    }
    if (!ttlPass) console.error('   （s5 未走完，见上方失败项）');

    return 0;
  } catch (e) {
    console.error('\n❌ 单人/每日/排行榜/统计冒烟异常：', e.message);
    return 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (staticServer) staticServer.close();
    await killBackend(backend);
    await cleanupDb(DB_PATH);
  }
}

const exitCode = await main();
finish(exitCode);
