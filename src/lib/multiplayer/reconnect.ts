import { findCharacterByName } from '@/lib/game-engine';
import type { Character, GuessResult, GuessComparisons, GuessStatus } from '@/types/character';

export interface RoundSnapshot {
  hasActiveRound?: boolean;
  myGuessChain?: string[];
  myColorRows?: string[][];
  myAlterFlags?: boolean[];
  myGuessed?: boolean;
  myExhausted?: boolean;
  maxGuesses?: number;
}

/**
 * 服务端 colorRows 的一行 → GuessComparisons。
 * 行结构（server/socket/guesses.js `multi:guess` 里构造，与 ALL_ATTR_KEYS 同序）：
 *   [0] 名称列 correct/wrong，[1..9] = class, subclass, faction, rarity, race,
 *   gender, releaseYear, position, tags，[10] = artist（可选词条，仅自定义房）。
 * 重连时服务端只回传这种压缩行（它同时是发给对手看的那份），这里还原成前端棋盘用的形状。
 * ⚠️ 旧服务端没有 [10] → s(undefined) = 'wrong'，但标准房不渲染画师列，无影响。
 */
function rowToComparisons(row?: string[]): GuessComparisons {
  const s = (v?: string): GuessStatus => (v === 'correct' || v === 'close' ? v : 'wrong');
  return {
    class: s(row?.[1]), subclass: s(row?.[2]), faction: s(row?.[3]),
    rarity: s(row?.[4]), race: s(row?.[5]), gender: s(row?.[6]),
    releaseYear: s(row?.[7]), position: s(row?.[8]), tags: s(row?.[9]),
    artist: s(row?.[10]),
  };
}

/** 旧服务端无快照时保留本地棋盘，明确处于局间时清空。缺失干员仍消耗猜测次数。 */
export function restoreRound(d: RoundSnapshot, characters: Character[], now: number) {
  const active = d.hasActiveRound === true;
  const snapshot = active && Array.isArray(d.myGuessChain) && Array.isArray(d.myColorRows)
    && d.myColorRows.length === d.myGuessChain.length;
  const chain = snapshot ? d.myGuessChain ?? [] : [];
  const rows = snapshot ? d.myColorRows ?? [] : [];
  const flags = Array.isArray(d.myAlterFlags) && d.myAlterFlags.length === chain.length ? d.myAlterFlags : [];
  const guesses: GuessResult[] = [];
  for (const [i, name] of chain.entries()) {
    const character = findCharacterByName(characters, name);
    if (!character) continue;
    guesses.push({
      character,
      comparisons: rowToComparisons(rows[i]),
      timestamp: now - (chain.length - i),
      ...(rows[i]?.[0] === 'correct' ? { correct: true } : {}),
      ...(flags[i] ? { isAlter: true } : {}),
    });
  }
  return {
    status: active && d.myGuessed ? 'won' as const : active && d.myExhausted ? 'lost' as const : 'playing' as const,
    target: null,
    remainingGuesses: Math.max(0, (d.maxGuesses ?? 8) - chain.length),
    difficulty: 'hard' as const,
    ...(d.hasActiveRound === false || snapshot ? { guesses } : {}),
  };
}
