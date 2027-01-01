import type { Badge, BadgeId } from '../../../shared/achievements.js';
import type { Locale } from '@/lib/i18n';

// 仅在打开档案或解锁勋章后加载长文案，首页不打包整本图鉴。
type Inscription = readonly [name: string, title: string, goal: string, gild?: string];
const zh: Record<BadgeId, Inscription> = {
  first: ['开卷', '见习调查员', '在经典模式中首次猜中干员'],
  third: ['三步之内', '快笔记录员', '经典模式中，3 猜以内获胜'],
  last: ['最后一行', '压轴解谜人', '经典模式中，恰好在第 8 猜获胜'],
  bullseye: ['一眼认出', '直觉派', '经典模式中，第一猜就命中'],
  expert: ['隐去星级', '深度观察者', '赢得一局困难难度的经典模式'],
  precise: ['精准索引', '首席检索员', '经典困难模式中，累计 5 次在 3 猜以内获胜'],
  run: ['连贯推演', '连胜推理家', '经典模式连续获胜 3 局', '经典模式连续获胜 7 局'],
  roster: ['熟悉的面孔', '人事档案员', '经典模式累计猜中 12 名不同干员', '累计猜中 50 名不同干员'],
  istina: ['书页间的星', '真理的同桌', '在经典模式中猜中真理'],
  today: ['今日留痕', '晨读生', '完成一次每日挑战，至少猜 1 次'],
  dawn: ['晨光初现', '晨光拾取者', '在每日挑战中首次猜中干员'],
  week: ['七日书签', '常驻读者', '累计参与 7 天每日挑战', '连续参与 7 天每日挑战'],
  month: ['月相记录', '月相观测员', '累计参与 30 天每日挑战', '连续参与 30 天每日挑战'],
  early: ['早间速读', '晨间速记员', '每日挑战中，3 猜以内获胜'],
  sunset: ['日落之前', '末班车乘客', '每日挑战中，恰好在第 8 猜获胜'],
  orbit: ['星轨相连', '追星人', '连续 3 天猜中每日挑战的干员'],
  question: ['第一份口供', '提问者', '在海龟汤模式中首次猜中干员'],
  brief: ['恰到好处', '精简派', '海龟汤中，提问 1 至 5 次后猜中', '提问 1 至 3 次后猜中'],
  verdict: ['只点一次名', '果断的侦探', '海龟汤中，提问后第一次点名就猜中'],
  silent: ['无声问答', '沉默的侦探', '在海龟汤中，不提问就猜中干员'],
  analyst: ['问答笔记', '询证专家', '在海龟汤模式中累计获胜 10 局'],
  circuit: ['接通回路', '调试员', '首次赢下一整场人机对战'],
  gear: ['齿轮咬合', '机械师', '赢下一场普通人机对战'],
  override: ['超出预判', '策略分析师', '赢下一场困难人机对战'],
  nightmare: ['长夜终明', '噩梦终结者', '赢下一场噩梦人机对战'],
  spectrum: ['全频扫描', '全频操作员', '分别战胜简单、普通、困难和噩梦人机'],
  duel: ['对桌而坐', '对局来客', '完成一场标准多人对战，至少猜 1 次'],
  victor: ['先下一城', '对决者', '赢下一场标准多人对战'],
  sweep: ['无懈可击', '零封高手', '标准多人三局两胜或更长赛制中，零封对手'],
  reverse: ['翻转棋局', '逆转专家', '标准多人对战中，输掉首局后翻盘，全场无平局'],
  arena: ['十场交锋', '竞技常客', '累计赢下 10 场标准多人对战'],
  notes: ['十页笔记', '笔记收藏家', '在计入档案的模式中累计获胜 10 次'],
  volume: ['百页成册', '档案编纂者', '在计入档案的模式中累计获胜 100 次'],
  paths: ['交叉验证', '多面手', '在 3 种不同模式中获胜', '在全部 5 种模式中获胜'],
  trio: ['由浅入深', '全科读者', '分别赢得简单、普通、困难难度的经典模式'],
  again: ['另起一页', '不屈的推理家', '经典模式连续失利至少 2 局后获胜'],
};
const en: Record<BadgeId, Inscription> = {
  first: ['Open Book', 'Junior Detective', 'Solve your first Classic puzzle'],
  third: ['Three Steps', 'Quick Scribe', 'Win Classic in 3 guesses or fewer'],
  last: ['Last Line', 'Closer', 'Win Classic on guess 8'],
  bullseye: ['At First Sight', 'Intuitive', 'Win Classic on the first guess'],
  expert: ['Hidden Stars', 'Observer', 'Win Classic on Hard'],
  precise: ['Exact Index', 'Lead Researcher', 'Win Hard Classic in 3 guesses or fewer 5 times'],
  run: ['In Sequence', 'On a Roll', 'Win 3 Classic games in a row', 'Win 7 Classic games in a row'],
  roster: ['Familiar Faces', 'Archivist', 'Solve for 12 unique operators in Classic', 'Solve for 50 unique operators'],
  istina: ['A Star Between Pages', 'Istina’s Deskmate', 'Find Istina in Classic'],
  today: ['First Entry', 'Morning Reader', 'Finish a Daily with at least one guess'],
  dawn: ['Daybreak', 'Early Bird', 'Solve your first Daily'],
  week: ['Seven Bookmarks', 'Regular Reader', 'Play the Daily on 7 days', 'Play the Daily 7 days in a row'],
  month: ['Lunar Journal', 'Moonwatcher', 'Play the Daily on 30 days', 'Play the Daily 30 days in a row'],
  early: ['Speed Reading', 'Fast Reader', 'Solve a Daily in 3 guesses or fewer'],
  sunset: ['Before Sunset', 'Late Arrival', 'Solve a Daily on guess 8'],
  orbit: ['In Orbit', 'Stargazer', 'Solve the Daily 3 days in a row'],
  question: ['A First Lead', 'Inquirer', 'Solve your first Turtle Soup puzzle'],
  brief: ['Just Enough', 'Minimalist', 'Solve Turtle Soup after 1–5 questions', 'Solve after 1–3 questions'],
  verdict: ['One Name', 'Decisive Detective', 'Ask at least one question, then win Turtle Soup on the first guess'],
  silent: ['In Silence', 'Silent Detective', 'Solve Turtle Soup without asking a question'],
  analyst: ['Case Notes', 'Interviewer', 'Solve 10 Turtle Soup puzzles'],
  circuit: ['Contact', 'Debugger', 'Win your first full bot match'],
  gear: ['In Gear', 'Mechanic', 'Beat the Normal bot'],
  override: ['Override', 'Strategist', 'Beat the Hard bot'],
  nightmare: ['Night’s End', 'Dreamcatcher', 'Beat the Nightmare bot'],
  spectrum: ['Full Spectrum', 'Operator', 'Beat all 4 bot levels'],
  duel: ['Across the Table', 'Challenger', 'Finish a standard duel with at least one guess'],
  victor: ['First Victory', 'Duelist', 'Win a standard duel'],
  sweep: ['Clean Sweep', 'Unbeaten', 'Win a best-of-3 or longer standard duel without conceding a round'],
  reverse: ['Turn the Tables', 'Comeback Artist', 'Lose the first round and win a standard duel with no draws'],
  arena: ['Ten Victories', 'Arena Regular', 'Win 10 standard duels'],
  notes: ['Ten Pages', 'Note Taker', 'Win 10 times across eligible modes'],
  volume: ['A Full Volume', 'Editor', 'Win 100 times across eligible modes'],
  paths: ['Cross-check', 'All-rounder', 'Win in 3 different modes', 'Win in all 5 modes'],
  trio: ['Three Levels', 'Versatile Reader', 'Win Classic on Easy, Normal and Hard'],
  again: ['A New Page', 'Persistent Sleuth', 'Win Classic after at least 2 consecutive losses'],
};

export function inscription(id: BadgeId, locale: Locale) {
  const [name, title, goal, gild] = (locale === 'en' ? en : zh)[id];
  return { name, title, goal, gild };
}

export const groups = {
  single: ['经典', 'Classic', '/game'],
  daily: ['每日挑战', 'Daily', '/daily'],
  turtle: ['海龟汤', 'Turtle Soup', '/turtle'],
  bot: ['人机', 'Bot', '/bot'],
  multi: ['多人', 'Duel', '/multiplayer'],
  journey: ['综合', 'Milestones', '/'],
} as const;
export const groupIds = Object.keys(groups) as Badge['group'][];
export const rankNames = {
  'zh-CN': ['', '白银', '青碧', '紫晶', '鎏金', '特别'],
  en: ['', 'Silver', 'Jade', 'Amethyst', 'Gold', 'Special'],
};
