'use client';

import { useState, useRef, useMemo, useEffect } from 'react';
import { useI18n } from '@/lib/i18n';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SoloMenu } from '@/components/solo/SoloMenu';
import { SoloRound } from '@/components/solo/SoloRound';
import { ScrollSlider } from '@/components/ScrollSlider';
import { ENEMY_MAX_GUESSES, useEnemyStore } from '@/stores/enemy-store';
import { getEnemyPoolByDifficulty, searchEnemies } from '@/lib/enemy-engine';
import enemiesData from '@/data/enemy-characters.json';
import type { Enemy, EnemyGuessComparisons, GuessStatus } from '@/types/enemy';

const enemies = enemiesData as Enemy[];

const ENEMY_LEVELS = ([
  { key: 'easy', label: 'difficulty.easy', color: 'var(--success)', pool: 'enemy.boss', icon: '🌱' },
  { key: 'normal', label: 'difficulty.medium', color: 'var(--warning)', pool: 'enemy.elite', icon: '⚔️' },
  { key: 'hard', label: 'difficulty.hard', color: 'var(--danger)', pool: 'enemy.all', icon: '💀' },
] as const).map(level => ({
  ...level,
  count: getEnemyPoolByDifficulty(enemies, level.key).length,
}));

/** 评级 → V12 语义格类（正确 / 接近 / 失准），配色由 .gcell.ok/.warn/.no 提供 */
const RATING_CLASS: Record<GuessStatus, string> = {
  correct: 'ok',
  close: 'warn',
  wrong: 'no',
};

const ENEMY_COLUMNS: { key: keyof EnemyGuessComparisons | 'name'; label: string }[] = [
  { key: 'name', label: 'enemy.column.name' },
  { key: 'race', label: 'enemy.column.race' },
  { key: 'level', label: 'enemy.column.level' },
  { key: 'attackType', label: 'enemy.column.attackType' },
  { key: 'damageType', label: 'enemy.column.damageType' },
  { key: 'motion', label: 'enemy.column.motion' },
  { key: 'endure', label: 'enemy.column.endure' },
  { key: 'attack', label: 'enemy.column.attack' },
  { key: 'defence', label: 'enemy.column.defence' },
  { key: 'moveSpeed', label: 'enemy.column.moveSpeed' },
  { key: 'attackSpeed', label: 'enemy.column.attackSpeed' },
  { key: 'resistance', label: 'enemy.column.resistance' },
];

/** 评级类数值列 —— 走 .gcell.num 的等宽数字（设计稿 index-v12-game.html:897-902） */
const ENEMY_NUMERIC_COLUMNS = new Set<string>([
  'endure', 'attack', 'defence', 'moveSpeed', 'attackSpeed', 'resistance',
]);

function getEnemyDisplayValue(enemy: Enemy, key: keyof EnemyGuessComparisons): string {
  return enemy[key] || '';
}

function estimateTextWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    if (ch === ' ') { w += 4; }
    else if (/[一-鿿　-〿＀-￯★]/.test(ch)) { w += 14; }
    else { w += 8; }
  }
  return w;
}

function computeEnemyColWidths(guesses: { enemy: Enemy }[], labels: string[], english: boolean): number[] {
  const widths = labels.map(label => estimateTextWidth(label) + 28);
  for (const g of guesses) {
    for (let i = 0; i < ENEMY_COLUMNS.length; i++) {
      const col = ENEMY_COLUMNS[i];
      const text = col.key === 'name' ? (english && g.enemy.nameEn || g.enemy.name) : getEnemyDisplayValue(g.enemy, col.key as keyof EnemyGuessComparisons);
      const w = estimateTextWidth(text) + 28;
      if (w > widths[i]) widths[i] = w;
    }
  }
  return widths;
}

export default function EnemyPage() {
  const { t, locale } = useI18n();
  const enStore = useEnemyStore();
  // Enemy search state
  const [enemyQuery, setEnemyQuery] = useState('');
  const [enemySuggestions, setEnemySuggestions] = useState<Enemy[]>([]);
  const [enemyDropdown, setEnemyDropdown] = useState(false);
  const [enemySelIdx, setEnemySelIdx] = useState(-1);
  const enemyInputRef = useRef<HTMLInputElement>(null);
  const enemyDropdownRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { guesses, status, target, remainingGuesses } = enStore;
  const guessedIds = new Set(guesses.map(g => g.enemy.id));

  // Enemy search
  const handleEnemyQueryChange = (val: string) => {
    setEnemyQuery(val);
    if (val.trim()) {
      setEnemySuggestions(searchEnemies(enemies, val).filter(e => !guessedIds.has(e.id)));
      setEnemyDropdown(true);
      setEnemySelIdx(-1);
    } else {
      setEnemySuggestions([]);
      setEnemyDropdown(false);
    }
  };

  const selectEnemy = (enemy: Enemy) => {
    setEnemyQuery('');
    setEnemyDropdown(false);
    if (enStore.status !== 'playing') return;
    enStore.submitGuess(enemy.name);
  };

  const handleEnemyKey = (e: React.KeyboardEvent) => {
    if (!enemyDropdown || enemySuggestions.length === 0) {
      if (e.key === 'Enter' && enemyQuery.trim()) {
        const found = searchEnemies(enemies, enemyQuery).filter(en => !guessedIds.has(en.id));
        if (found.length > 0) selectEnemy(found[0]);
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setEnemySelIdx(i => Math.min(i + 1, enemySuggestions.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setEnemySelIdx(i => Math.max(i - 1, -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); selectEnemy(enemySuggestions[Math.max(0, enemySelIdx)]); }
    else if (e.key === 'Escape') { setEnemyDropdown(false); }
  };

  // Click outside enemy dropdown
  useEffect(() => {
    if (!enemyDropdown) return;
    const handler = (e: MouseEvent) => {
      if (enemyDropdownRef.current && !enemyDropdownRef.current.contains(e.target as Node)) {
        setEnemyDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [enemyDropdown]);

  const labels = useMemo(() => ENEMY_COLUMNS.map(col => t(col.label)), [t]);
  const enemyColWidths = useMemo(() => computeEnemyColWidths(guesses, labels, locale === 'en'), [guesses, labels, locale]);
  const enemyTotalW = enemyColWidths.reduce((a, b) => a + b, 0);
  const enemyColPcts = enemyColWidths.map(w => (w / Math.max(enemyTotalW, 1)) * 100 + '%');

  return (
    <div className="page">
      <Header />
      {status === 'idle' || status === 'error' ? (
        <SoloMenu enemy title={t('enemy.title')} description={t('enemy.desc', {
          count: enemies.length, columns: ENEMY_COLUMNS.length - 1,
        })}>
          {status === 'error' && <p role="alert">{t('enemy.loadFailed')}</p>}
          <div className="stats stats-3" style={{ marginTop: '16px' }}>
            {ENEMY_LEVELS.map(d => (
              <button key={d.key} onClick={() => enStore.startGame(d.key)} data-testid="solo-diff-card" className="menu-card" style={{
                '--menu-color': d.color, cursor: 'pointer', textAlign: 'left',
              } as React.CSSProperties}>
                <span className="menu-icon">{d.icon}</span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <span className="menu-label">{t(d.label)}</span>
                  <span className="menu-description">{t('enemy.pool', { count: d.count, group: t(d.pool), guesses: ENEMY_MAX_GUESSES[d.key] })}</span>
                </span>
              </button>
            ))}
          </div>
        </SoloMenu>
      ) : (
        <SoloRound status={status} target={target} guessCount={guesses.length}
          remaining={remainingGuesses} recorded={false} reset={enStore.reset} giveUp={enStore.giveUp}
          replay={() => { setEnemyQuery(''); setEnemyDropdown(false); enStore.startGame(enStore.difficulty); }}>
          <div className="sbox" style={{ maxWidth: '500px', margin: '0 auto 20px' }}>
            <div className="search-box">
              <input
                ref={enemyInputRef}
                type="text"
                value={enemyQuery}
                onChange={e => handleEnemyQueryChange(e.target.value)}
                onKeyDown={handleEnemyKey}
                placeholder={t('enemy.placeholder')}
                aria-label={t('enemy.placeholder')}
                disabled={status !== 'playing'}
                className="search-input"
                style={{ opacity: status !== 'playing' ? 0.5 : 1 }}
              />
            </div>
            {enemyDropdown && enemySuggestions.length > 0 && (
              <div ref={enemyDropdownRef} className="sugg" style={{ maxHeight: '300px', overflowY: 'auto' }}>
                {enemySuggestions.map((e, i) => (
                  <button type="button" key={e.id} onClick={() => selectEnemy(e)} className={i === enemySelIdx ? 'si active' : 'si'}>
                    <span className="sn3">{locale === 'en' && e.nameEn ? e.nameEn : e.name}</span>
                    <span className="se2">{e.race} · {e.level}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div style={{ marginTop: '4px' }}>
            <div ref={scrollRef} className="table-wrap scroll-slider-container" style={{ scrollBehavior: 'smooth' }}>
              <table className="guess-table enemy" style={{
                width: '100%', tableLayout: 'fixed',
                minWidth: `${Math.max(enemyTotalW, 320)}px`,
              }}>
                <thead>
                  <tr>
                    {ENEMY_COLUMNS.map((col, i) => (
                      <th key={col.key} className="zh" style={{ width: enemyColPcts[i] || undefined }}>
                        {labels[i]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {guesses.slice().reverse().map((g, i) => (
                    <tr key={i}>
                      {ENEMY_COLUMNS.map(col => {
                        if (col.key === 'name') {
                          const isCorrect = target && g.enemy.id === target.id;
                          return (
                            <td key={col.key}>
                              <div className={isCorrect ? 'gcell ok' : 'gcell name'}>{locale === 'en' && g.enemy.nameEn ? g.enemy.nameEn : g.enemy.name}</div>
                            </td>
                          );
                        }
                        const key = col.key as keyof EnemyGuessComparisons;
                        const s = g.comparisons[key];
                        const ratingClass = RATING_CLASS[s] || RATING_CLASS.wrong;
                        return (
                          <td key={col.key}>
                            <div className={`gcell ${ratingClass}${ENEMY_NUMERIC_COLUMNS.has(col.key) ? ' num' : ''}`}>
                              {getEnemyDisplayValue(g.enemy, key)}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ScrollSlider containerRef={scrollRef} />
            {guesses.length === 0 && (
              <div className="empty">
                <p className="etx">{t('enemy.start')}</p>
                <p className="ehint">{t('remainingGuesses', { count: remainingGuesses })}</p>
              </div>
            )}
          </div>
        </SoloRound>
      )}
      <Footer />
    </div>
  );
}
