import type { Character, Difficulty, GuessComparisons, GuessResult, GuessStatus } from '@/types/character';
import { pickRandom, dailySeed, seededRandom } from './utils';

/**
 * 按难度筛选角色池
 *
 * ⚠️ **medium 与 hard 返回的是同一个池子**（都是全量）——它们靠**渲染层**区分，不靠池子：
 *    经典模式在 game/page.tsx 用 `hideRarity={difficulty === 'hard'}` 把星级列藏掉。
 *    所以「难度」在这个函数里其实只有两档，三档是 UI 概念。
 *
 *    这给不共用那张表格的玩法留了个坑：海龟汤（/turtle）没有 hideRarity 这个杠杆，
 *    9 个提问维度对三档全开、次数也同为 MAX_ATTEMPTS，于是它的 medium 与 hard
 *    是**逐字相同的两局**。当前是照实保留、在卡片上如实标注池子大小，
 *    没有自行给 hard 编一条独有规则。
 */
export function getPoolByDifficulty(characters: Character[], difficulty: Difficulty): Character[] {
  switch (difficulty) {
    case 'easy':
      // 热门干员 + 全部六星
      return characters.filter(c => c.popularity === 'hot' || c.rarity >= 6);
    case 'medium':
      // 全部干员
      return characters;
    case 'hard':
    default:
      // 全部干员（但经典模式的表格隐藏星级列 —— 海龟汤没有这个区分手段，见上方注释）
      return characters;
  }
}

/**
 * 从角色池中选择目标（防连庄 + 支持每日种子）
 */
export function pickTarget(
  characters: Character[],
  difficulty: Difficulty,
  recentIds: string[] = [],
): Character {
  let pool = getPoolByDifficulty(characters, difficulty);

  // 防连庄：排除最近 ANTI_REPEAT 个干员（如果池子够大）
  if (recentIds.length > 0 && pool.length > recentIds.length + 5) {
    const filtered = pool.filter(c => !recentIds.includes(c.id));
    if (filtered.length > 0) pool = filtered;
  }

  // 池子为空时回退到全角色列表
  if (pool.length === 0) {
    pool = characters;
  }

  return pickRandom(pool);
}

/**
 * 每日挑战：基于日期种子的固定目标
 */
export function pickDailyTarget(characters: Character[], difficulty: Difficulty): Character {
  const pool = getPoolByDifficulty(characters, difficulty);
  if (pool.length === 0) {
    throw new Error('pickDailyTarget: no characters available for the given difficulty');
  }
  const rng = seededRandom(dailySeed());
  // warm-up：LCG 相邻种子只经过 1 次迭代时输出高度相关，需要跑 5 次让状态发散
  for (let i = 0; i < 5; i++) rng();
  const index = Math.floor(rng() * pool.length);
  return pool[index];
}

/**
 * 对比两个属性，返回 GuessStatus
 */
function compareAttribute(targetVal: string, guessVal: string): GuessStatus {
  return targetVal === guessVal ? 'correct' : 'wrong';
}

/**
 * 对比星级
 */
function compareRarity(target: number, guess: number): GuessStatus {
  if (target === guess) return 'correct';
  if (Math.abs(target - guess) === 1) return 'close';
  return 'wrong';
}

/**
 * 对比子职业：相同=correct，同职业大类=close，不同=wrong
 */
function compareSubclass(
  targetSubclass: string, targetClass: string,
  guessSubclass: string, guessClass: string
): GuessStatus {
  if (targetSubclass === guessSubclass) return 'correct';
  if (targetClass === guessClass) return 'close';
  return 'wrong';
}

/**
 * 对比阵营：
 * - 完全一致 → green
 * - 一方是纯主阵营(无逗号)且匹配另一方的任一部分 → green (乌萨斯 vs 乌萨斯,学生自治团)
 * - 双方都是复合阵营，主阵营同但子阵营不同 → close (罗德岛,A1 vs 罗德岛,A4)
 * - 同阵营大组 → close
 */
function compareFaction(targetFaction: string, guessFaction: string): GuessStatus {
  const t = targetFaction.trim();
  const g = guessFaction.trim();
  if (t === g) return 'correct';

  const targetParts = t.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const guessParts = g.split(/[,，]/).map(s => s.trim()).filter(Boolean);

  const targetIsSimple = targetParts.length === 1;
  const guessIsSimple = guessParts.length === 1;

  // 一方是简单阵营，匹配另一方的主阵营 → close (同主阵营但一方无子阵营)
  if (targetIsSimple && guessParts.includes(t)) return 'close';
  if (guessIsSimple && targetParts.includes(g)) return 'close';

  // 同主阵营 → close (无论另一方是简单还是复合)
  if (targetParts[0] === guessParts[0]) return 'close';

  // 阵营大组归类 → close
  // NOTE: factionGroups is game design data intentionally maintained in-code.
  // These groupings represent lore-based faction relationships in Arknights.
  const factionGroups: string[][] = [
    ['罗德岛', '巴别塔'],
    ['炎', '龙门'],
    ['深海猎人', '阿戈尔'],
    ['乌萨斯'],
    ['维多利亚', '塔拉'],
    ['哥伦比亚', '汐斯塔', '莱茵生命', '黑钢国际'],
    ['叙拉古'],
    ['卡西米尔'],
    ['谢拉格', '喀兰贸易'],
  ];

  for (const group of factionGroups) {
    const targetIn = targetParts.some(p => group.includes(p));
    const guessIn = guessParts.some(p => group.includes(p));
    if (targetIn && guessIn) return 'close';
  }

  return 'wrong';
}

/**
 * 根据名字查找角色
 */
export function findCharacterByName(characters: Character[], name: string): Character | undefined {
  const trimmed = name.trim();
  return characters.find(
    c => c.name === trimmed || c.nameEn.toLowerCase() === trimmed.toLowerCase()
  );
}

/** 人机预热与棋盘共用同一套判定。顺序固定，阵营比较有方向性。 */
export function compareCell(key: keyof GuessComparisons, target: Character, guess: Character): GuessStatus {
  switch (key) {
    case 'class': return compareAttribute(target.class, guess.class);
    case 'subclass': return compareSubclass(target.subclass, target.class, guess.subclass, guess.class);
    case 'faction': return compareFaction(target.faction, guess.faction);
    case 'rarity': return compareRarity(target.rarity, guess.rarity);
    case 'race': return compareAttribute(target.race, guess.race);
    case 'gender': return compareAttribute(target.gender, guess.gender);
    case 'releaseYear': return compareYear(target.releaseYear || 0, guess.releaseYear || 0);
    case 'tags': return compareTags(target.tags || [], guess.tags || []);
    case 'position': return comparePosition(target.position, guess.position);
    case 'artist': return compareArtist(target.artist, guess.artist);
  }
}

export function compareGuess(target: Character, guess: Character): GuessComparisons {
  return {
    class: compareCell('class', target, guess),
    subclass: compareCell('subclass', target, guess),
    faction: compareCell('faction', target, guess),
    rarity: compareCell('rarity', target, guess),
    race: compareCell('race', target, guess),
    gender: compareCell('gender', target, guess),
    releaseYear: compareCell('releaseYear', target, guess),
    tags: compareCell('tags', target, guess),
    position: compareCell('position', target, guess),
    artist: compareCell('artist', target, guess),
  };
}

function comparePosition(tPos: string, gPos: string): GuessStatus {
  // Empty/falsy position (e.g. missing data) always returns 'wrong'
  if (!tPos || !gPos) return 'wrong';
  if (tPos === gPos) return 'correct';
  // 有一方是"皆可"→ close
  if (tPos === '皆可' || gPos === '皆可') return 'close';
  return 'wrong';
}

/**
 * 对比画师：严格相等，不做「接近」判定（画师之间没有先后/亲疏关系）。
 * 与 comparePosition 一样对缺失数据设防 —— 两边都缺时**不能**判 correct，
 * 否则 `undefined === undefined` 会给玩家一个撒谎的绿格。
 * ⚠️ 与 server/game-engine.js 的同名函数保持逐字一致（那对文件本就有漂移史）。
 */
function compareArtist(tArtist: string, gArtist: string): GuessStatus {
  if (!tArtist || !gArtist) return 'wrong';
  return tArtist === gArtist ? 'correct' : 'wrong';
}

function compareTags(targetTags: string[], guessTags: string[]): GuessStatus {
  if (!targetTags.length || !guessTags.length) return 'wrong';
  const common = targetTags.filter(t => guessTags.includes(t));
  if (common.length === targetTags.length && common.length === guessTags.length) return 'correct';
  if (common.length > 0) return 'close';
  return 'wrong';
}

function compareYear(targetYear: number, guessYear: number): GuessStatus {
  if (targetYear === 0 || guessYear === 0) return 'wrong';
  if (targetYear === guessYear) return 'correct';
  if (Math.abs(targetYear - guessYear) === 1) return 'close';
  return 'wrong';
}

/**
 * 检查是否获胜（名字匹配）
 */
export function isWin(target: Character, guess: Character): boolean {
  return target.id === guess.id;
}

/**
 * 检查是否为异格关系（同一个人不同代号）
 */
export function isAlterRelation(target: Character, guess: Character): boolean {
  // 猜的是目标的异格形态
  if (guess.alterBase && guess.alterBase === target.name) return true;
  // 目标是猜的异格形态
  if (target.alterBase && target.alterBase === guess.name) return true;
  // 同一个人在不同形态下的 alterBase 相同
  if (guess.alterBase && target.alterBase && guess.alterBase === target.alterBase) return true;
  // 反向: 目标的 _alters 包含猜测
  if (target._alters) {
    const alters = target._alters.split(',').map(s => s.trim()).filter(Boolean);
    if (alters.includes(guess.name)) return true;
  }
  if (guess._alters) {
    const alters = guess._alters.split(',').map(s => s.trim()).filter(Boolean);
    if (alters.includes(target.name)) return true;
  }
  return false;
}

/**
 * 创建猜测结果
 */
export function makeGuess(
  target: Character,
  guessedChar: Character,
): GuessResult {
  return {
    character: guessedChar,
    comparisons: compareGuess(target, guessedChar),
    timestamp: Date.now(),
  };
}

/**
 * 获取所有可能的属性值列表（用于搜索建议）
 */
export function getAllNames(characters: Character[]): string[] {
  const names: string[] = [];
  for (const c of characters) {
    names.push(c.name);
    if (c.nameEn !== c.name) names.push(c.nameEn);
  }
  return names;
}

/**
 * 搜索匹配的角色（中英文模糊匹配，精确匹配优先）
 */
export function searchCharacters(characters: Character[], query: string): Character[] {
  if (!query.trim()) return [];
  const q = query.trim().toLowerCase();

  // 分三档排序：精确匹配 > 开头匹配 > 包含匹配
  const exact: Character[] = [];
  const starts: Character[] = [];
  const contains: Character[] = [];
  const seen = new Set<string>();

  for (const c of characters) {
    if (seen.has(c.id)) continue;
    const nameLow = c.name.toLowerCase();
    const nameEnLow = c.nameEn.toLowerCase();

    if (nameLow === q || nameEnLow === q) {
      exact.push(c);
      seen.add(c.id);
    } else if (nameLow.startsWith(q) || nameEnLow.startsWith(q)) {
      starts.push(c);
      seen.add(c.id);
    } else if (nameLow.includes(q) || nameEnLow.includes(q)) {
      contains.push(c);
      seen.add(c.id);
    }
  }

  return [...exact, ...starts, ...contains].slice(0, 8);
}
