'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { GameEndDialog } from '@/components/GameEndDialog';
import { useI18n } from '@/lib/i18n';
import type { Character, GameStatus } from '@/types/character';
import type { Enemy } from '@/types/enemy';

interface Props {
  status: GameStatus;
  target: Character | Enemy | null;
  guessCount: number;
  remaining: number;
  recorded: boolean;
  reset: () => void;
  giveUp: () => void;
  replay: () => void;
  onView?: () => void;
  children: ReactNode;
}

function Result({ status, target, guessCount, recorded, replay, onView }: Omit<Props, 'children' | 'reset' | 'giveUp' | 'remaining'>) {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    // 留出最后一行反馈动画的时间，存档也在弹窗读取连胜前完成。
    const timer = setTimeout(() => setReady(true), status === 'won' ? 800 : 0);
    return () => clearTimeout(timer);
  }, [status]);
  if (!ready) return null;
  if (closed) return (
    <div className="bar-actions" style={{ justifyContent: 'center' }}>
      <button onClick={replay} className="btn-p btn-shine">🔄 {t('playAgain')}</button>
    </div>
  );
  return (
    <GameEndDialog status={status} target={target} guessCount={guessCount} recorded={recorded}
      onClose={() => { setClosed(true); onView?.(); }} onNewGame={replay} />
  );
}

export function SoloRound({ status, target, remaining, guessCount, recorded, reset, giveUp, replay, onView, children }: Props) {
  const router = useRouter();
  const { t } = useI18n();
  const enemy = target && 'level' in target;
  return (
    <main className="page-scroll">
      <div className="hud" style={{ flexWrap: 'wrap', maxWidth: 'var(--content-max)', margin: '0 auto 20px' }}>
        <button onClick={() => { reset(); router.push('/'); }} className="btn-o">← {t('game.back')}</button>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <span className="bdg bdg-mc">{enemy ? '⚔️ ' + t('enemy.badge') : '🎯 ' + t('game.operator')}</span>
          {status === 'playing' && (
            <span className={remaining <= 3 ? 'bdg bdg-dan' : 'bdg bdg-no'}>
              <span style={remaining <= 3 ? { animation: 'urgent-pulse 1.2s ease-in-out infinite' } : undefined}>
                {t('game.guessesLeft', { count: remaining })}
              </span>
            </span>
          )}
          {status === 'won' && <span className="bdg bdg-ok">🎉 {t('guessCorrect')}</span>}
          {status === 'lost' && <span className="bdg bdg-dan">{t('outOfGuesses')}</span>}
          {status === 'playing' && <button onClick={giveUp} className="btn-o btn-dan">{t('game.giveUp')}</button>}
        </div>
      </div>
      <div style={{ maxWidth: 'var(--content-max)', margin: '0 auto' }}>{children}</div>
      {(status === 'won' || status === 'lost') && (
        <Result status={status} target={target} guessCount={guessCount}
          recorded={recorded} replay={replay} onView={onView} />
      )}
    </main>
  );
}
