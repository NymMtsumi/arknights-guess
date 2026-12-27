import { getAllCharacters } from '../game-engine.js';

/**
 * 猜测序列落库（2026-10-17 加）：把「玩家按顺序猜了哪些干员」存进 `games.guess_log`。
 *
 * 为什么：用户要「用用户数据训练人机」，而在此之前全库只有 `guess_count`（猜了几次），
 * 没有任何一条能回答「先猜谁、后猜谁」—— 没有序列就没法做行为模仿，也没法反推人类选点。
 *
 * 校验（**客户端上报天然可伪造**，所以只做白名单与长度钳制，且这些数据**不进任何榜单**）：
 *   · 元素必须是字符串，且能在服务端干员表里找到对应 id（找不到的直接丢弃）；
 *   · 最长 MAX_GUESS_LOG 条（单人 8 次、海龟汤 24 次都装得下；超出的截断而非报错）；
 *   · 去重**不做**：重复猜测本身是有意义的信号（旧版 easy 有 24.7% 的局重复猜同一个人）。
 *
 * ⚠️ 干员索引惰性构建：服务启动早期 getAllCharacters() 可能还没有数据，
 *    这时**不缓存**空表，下次请求再建（否则整进程的序列会被全部丢弃）。
 */
const MAX_GUESS_LOG = 24;
let CHAR_INDEX = null;
function charIndex() {
  const list = getAllCharacters() || [];
  if (CHAR_INDEX?.source === list) return CHAR_INDEX;
  if (list.length === 0) return { ids: new Set(), byName: new Map() };
  CHAR_INDEX = {
    source: list,
    ids: new Set(list.map((c) => c.id)),
    byName: new Map(list.map((c) => [c.name, c.id])),
  };
  return CHAR_INDEX;
}

/**
 * 把客户端上报的 guesses 洗成「合法条目」的 JSON 数组，无可留内容时返回 null。
 *
 * 2026-10-18 起条目带时间：`{ id, t, r }`
 *   · id：干员 id（白名单校验，不在表里的丢弃）
 *   · t ：该步相对**本小局开始**的毫秒（0 ~ 10 分钟，越界钳制而不是丢弃 ——
 *         丢弃会让后续步数错位，钳制只是把异常值压到边界）
 *   · r ：小局序号（0 ~ 20，单人/每日恒 0）
 * 仍然接受**纯字符串**条目（第一版客户端的形式）：向后兼容，避免老标签页被拒。
 * 去重**不做**：重复猜测本身是有意义的信号（旧版 easy 有 24.7% 的局重复猜同一个人）。
 */
export function sanitizeGuessLog(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const idx = charIndex();
  const out = [];
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(n) ? n : lo)));
  for (const x of raw.slice(0, MAX_GUESS_LOG)) {
    if (typeof x === 'string') {
      const id = x.trim();
      if (!id || id.length > 64) continue;
      if (idx.ids.size > 0 && !idx.ids.has(id)) continue;
      out.push(id);
      continue;
    }
    if (!x || typeof x !== 'object') continue;
    const rawId = typeof x.id === 'string' ? x.id.trim() : '';
    if (!rawId || rawId.length > 64) continue;
    if (idx.ids.size > 0 && !idx.ids.has(rawId)) continue;
    out.push({ id: rawId, t: clamp(x.t, 0, 600_000), r: clamp(x.r, 0, 20) });
  }
  return out.length ? JSON.stringify(out) : null;
}

/**
 * 每日挑战的会话里存的是**名字**（+ 与服务端时钟对齐的每步时刻），落库统一转成 id。
 * 2026-10-18 起同时带 `t`（相对会话开始）与 `r`（每日只有一局，恒 0）——
 * 每日是**服务端权威**模式，所以这里的耗时比客户端自报更可信，是校准「玩家步速 P」的首选样本。
 */
export function guessLogFromNames(names, times) {
  if (!Array.isArray(names) || names.length === 0) return null;
  const idx = charIndex();
  const out = [];
  for (let i = 0; i < names.length && out.length < MAX_GUESS_LOG; i++) {
    const n = names[i];
    if (typeof n !== 'string') continue;
    const id = idx.byName.get(n);
    if (!id) continue;
    const rawT = Array.isArray(times) ? times[i] : 0;
    const t = Math.max(0, Math.min(600_000, Math.round(Number.isFinite(rawT) ? rawT : 0)));
    out.push({ id, t, r: 0 });
  }
  return out.length ? JSON.stringify(out) : null;
}
