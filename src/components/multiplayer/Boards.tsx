import { useMemo, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { PARTY_ATTR_KEYS as ATTR_KEYS, ALL_ATTR_KEYS, ATTR_LABEL_KEYS } from '@/lib/party-constants';
import { GuessTable } from '@/components/GuessTable';
import { ScrollSlider } from '@/components/ScrollSlider';
import type { Character, GuessResult } from '@/types/character';

interface Props {
  guesses: GuessResult[];
  target: Character | null;
  hideRarity: boolean;
  bot?: boolean;
  displayAttributes: string[] | null;
  oppName: string;
  oppGuessCount: number;
  oppGrid: string[][];
}

function dot(status?: string) {
  if (status === 'correct') return 'opp-dot d-ok';
  if (status === 'close') return 'opp-dot d-cl';
  if (status === 'wrong') return 'opp-dot d-no';
  return 'opp-dot';
}

export function Boards({ guesses, target, hideRarity, displayAttributes, oppName, oppGuessCount, oppGrid, bot }: Props) {
  const { t } = useI18n();
  const myBoardScrollRef = useRef<HTMLDivElement>(null);
  const oppBoardScrollRef = useRef<HTMLDivElement>(null);
  // 展示列（自定义房按配置过滤；标准房 hard 隐藏 rarity）
  const displayCols = useMemo(() => {
    const attrs = displayAttributes ?? ATTR_KEYS.filter(a => !(hideRarity && a === 'rarity'));
    // ⚠️ 必须用 ALL_ATTR_KEYS 查下标：用 ATTR_KEYS 查 'artist' 会得到 -1 →
    //    dataIdx = 0 → 画师列会去读**名字列**的颜色（静默错位，不报错）。
    //    前 9 个词条在两个常量里下标相同，所以对标准房是 no-op。
    return [
      { key: 'name', label: t('table.name'), dataIdx: 0 },
      ...attrs.map(a => ({ key: a, label: t(ATTR_LABEL_KEYS[a]), dataIdx: 1 + (ALL_ATTR_KEYS as readonly string[]).indexOf(a) })),
    ];
  }, [displayAttributes, hideRarity, t]);

  return (
    <div className="flex flex-wrap gap-3">
      <div className="flex-1 basis-[48%] min-w-[260px]">
        <div className="board-ttl">{t('multi.yourGuesses')}</div>
        <div ref={myBoardScrollRef} className="scroll-slider-container overflow-x-auto scroll-smooth">
          <GuessTable guesses={guesses} target={target} hideRarity={hideRarity}
            displayAttributes={displayAttributes} staggerKey={guesses.length} />
        </div>
        <ScrollSlider containerRef={myBoardScrollRef} />
      </div>
      <div className="flex-1 basis-[48%] min-w-[260px]">
        <div className="board-ttl mc" data-testid={bot ? 'bot-board-title' : undefined}>{t('multi.oppGuesses', { name: oppName, count: oppGuessCount })}</div>
        <div ref={oppBoardScrollRef} className="scroll-slider-container overflow-x-auto scroll-smooth">
          <table className="opp-grid" data-testid={bot ? 'bot-opp-grid' : undefined}>
            <thead><tr>{displayCols.map(c => <th key={c.key} className={bot ? 'zh' : undefined}>{c.label}</th>)}</tr></thead>
            <tbody>
              {oppGrid.length === 0
                ? <tr><td colSpan={displayCols.length} className="empty">{t('multi.waitingOppGuess')}</td></tr>
                : [...oppGrid].reverse().map((row, i) => (
                  <tr key={oppGrid.length - i} data-testid={bot ? 'bot-opp-row' : undefined} className="animate-[surface-enter_0.35s_both]">
                    {displayCols.map(col => (
                      <td key={col.key}><span className={dot(row[col.dataIdx])} /></td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <ScrollSlider containerRef={oppBoardScrollRef} />
      </div>
    </div>
  );
}
