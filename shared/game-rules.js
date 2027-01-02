// colorRows[0] 是名字，后续位置依次对应标准词条和自建房专属词条。
export const ATTR_KEYS = /** @type {const} */ (['class', 'subclass', 'faction', 'rarity', 'race', 'gender', 'releaseYear', 'position', 'tags']);
export const OPTIONAL_ATTR_KEYS = /** @type {const} */ (['artist']);
export const ALL_ATTR_KEYS = [...ATTR_KEYS, ...OPTIONAL_ATTR_KEYS];
export const DAILY_MAX_GUESSES = 8;
export const DAILY_COLUMNS = ATTR_KEYS.filter(key => key !== 'rarity');

// 多人房时间以毫秒计，派对协议使用秒。
export const ROUND_TIME = 120_000;
export const ROUND_TIME_PRESETS = [30_000, 60_000, 90_000, ROUND_TIME, 180_000, 300_000];
export const PARTY_ROUND_TIMES = [60, 120, 180, 240, 300];
export const PARTY_MIN_PLAYERS = 3;
export const PARTY_MAX_PLAYERS = 8;
export const PARTY_MAX_GUESSES = 8;
