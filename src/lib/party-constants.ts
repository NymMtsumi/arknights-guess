import { ATTR_KEYS as PARTY_ATTR_KEYS, OPTIONAL_ATTR_KEYS } from '../../shared/game-rules.js';
export { PARTY_ATTR_KEYS, OPTIONAL_ATTR_KEYS };
export {
  ALL_ATTR_KEYS, ROUND_TIME, ROUND_TIME_PRESETS, PARTY_MIN_PLAYERS,
  PARTY_MAX_PLAYERS, PARTY_MAX_GUESSES, PARTY_ROUND_TIMES,
} from '../../shared/game-rules.js';

export type PartyAttrKey = typeof PARTY_ATTR_KEYS[number];
export type OptionalAttrKey = typeof OPTIONAL_ATTR_KEYS[number];

/**
 * 词条 → i18n 键（单一事实源）。
 *
 * ⚠️ 注意 `releaseYear` 映射到 `table.year`（不是 table.releaseYear）——
 *    这是历史命名，两侧 JSON 里就是这么写的。
 * ⚠️ stats 页不走这张表：它用模板字面量 ``t(`table.${a === 'releaseYear' ? 'year' : a}`)``，
 *    所以新增词条时**不需要**改那里（模板前缀已被 i18n 哨兵登记为动态覆盖）。
 */
export const ATTR_LABEL_KEYS: Record<string, string> = {
  class: 'table.class',
  subclass: 'table.subclass',
  faction: 'table.faction',
  rarity: 'table.rarity',
  race: 'table.race',
  gender: 'table.gender',
  releaseYear: 'table.year',
  position: 'table.position',
  tags: 'table.tags',
  artist: 'table.artist',
};
