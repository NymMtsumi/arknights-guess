'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { GameSearch } from '@/components/GameSearch';
import { GuessTable } from '@/components/GuessTable';
import { AttrChips } from '@/components/AttrChips';
import { SoloMenu } from '@/components/solo/SoloMenu';
import { SoloRound } from '@/components/solo/SoloRound';
import { useGameStore } from '@/stores/game-store';
import { useI18n } from '@/lib/i18n';
import { saveGameStats } from '@/lib/stats';
import { getServerUrl, getPlayerKey } from '@/lib/auth';
import { PARTY_ATTR_KEYS } from '@/lib/party-constants';
import type { Difficulty } from '@/types/character';

export default function GamePage() {
  const { t } = useI18n();
  const opStore = useGameStore();
  const { status, guesses, target, difficulty, attributes } = opStore;
  const guessedIds = useMemo(() => new Set(guesses.map(g => g.character.id)), [guesses]);
  const [flashTrigger, setFlashTrigger] = useState(0);
  const [customAttrs, setCustomAttrs] = useState<string[] | null>(null);
  const [customDiff, setCustomDiff] = useState<Difficulty>('medium');
  const [customOpen, setCustomOpen] = useState(false);
  const customAttrsTooFew = (customAttrs ?? PARTY_ATTR_KEYS).length < 3;

  // 只在本次游戏由进行中转为结束时存档，防止刷新或切页重复计分。
  const previous = useRef(status);
  const start = useRef(0);
  const times = useRef<number[]>([]);
  useEffect(() => {
    const wasPlaying = previous.current === 'playing';
    previous.current = status;
    if (status === 'playing' && !wasPlaying) {
      start.current = Date.now();
      times.current = [];
    }
    while (times.current.length < guesses.length) {
      times.current.push(start.current ? Math.max(0, Date.now() - start.current) : 0);
    }
    if (wasPlaying && (status === 'won' || status === 'lost') && attributes === null) {
      const log = guesses.map((g, i) => ({ id: g.character.id, t: times.current[i], r: 0 }));
      saveGameStats(status === 'won', guesses.length, difficulty, target?.name || '', 'single', log);
    }
  }, [status, guesses, difficulty, target, attributes]);

  useEffect(() => {
    if (status !== 'playing') return;
    const ac = new AbortController();
    const send = () => {
      const pk = getPlayerKey();
      if (!pk) return;
      fetch(`${getServerUrl()}/api/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerKey: pk }),
        signal: ac.signal,
      }).catch(() => {});
    };
    send();
    const interval = setInterval(send, 30_000);
    return () => { clearInterval(interval); ac.abort(); };
  }, [status]);


  const handleOpStart = (diff: Difficulty) => opStore.startGame(diff);
  // 自建房即使未改词条也不计分。重玩时继续传入同一组词条。
  const handleCustomStart = () => {
    if (!customAttrsTooFew) opStore.startGame(customDiff, customAttrs ?? [...PARTY_ATTR_KEYS]);
  };

  return (
    <div className="page">
      <Header />
      {status === 'idle' ? (
        <SoloMenu title={t('menu.classic')} description={t('selectDifficulty')}>
          <div className="stats stats-3" style={{ marginTop: '16px' }}>
            {(['easy', 'medium', 'hard'] as Difficulty[]).map((diff, i) => (
              <button key={diff} onClick={() => handleOpStart(diff)} data-testid="solo-diff-card" className="menu-card" style={{
                '--menu-color': i === 0 ? 'var(--success)' : i === 1 ? 'var(--primary)' : 'var(--danger)',
                cursor: 'pointer', textAlign: 'left',
              } as React.CSSProperties}>
                <span className="menu-icon">{i === 0 ? '🌱' : i === 1 ? '⚔️' : '💀'}</span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <span className="menu-label">{t(`difficulty.${diff}`)}</span>
                  <span className="menu-description">{t(`difficulty.${diff}Desc`)}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="stats stats-2" style={{ marginTop: '12px' }}>
            <button
              type="button"
              onClick={() => setCustomOpen(o => !o)}
              data-testid="solo-custom-card"
              aria-expanded={customOpen}
              className="menu-card"
              style={{
                '--menu-color': 'var(--col-single)',
                cursor: 'pointer',
                textAlign: 'left',
              } as React.CSSProperties}
            >
              <span className="menu-icon">🛠️</span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span className="menu-label">{t('game.customTitle')}</span>
                <span className="menu-description">{t('game.customNoRecord')}</span>
              </span>
            </button>

            <a
              href="/turtle"
              data-testid="solo-turtle-entry"
              className="menu-card"
              style={{
                '--menu-color': 'var(--col-single)',
                textAlign: 'left',
              } as React.CSSProperties}
            >
              <span className="menu-icon">🐢</span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span className="menu-label">{t('turtle.title')}</span>
                <span className="menu-description">{t('turtle.subtitle')}</span>
              </span>
            </a>
          </div>
          {customOpen && (
            <div className="card" data-testid="solo-custom-panel" style={{ marginTop: '12px' }}>
              <p className="sec-note" style={{ marginTop: 0 }}>
                {t('game.customDesc')}
              </p>

              <div className="cfg-row">
                <span className="cfg-lb">
                  {t('party.difficulty')}:
                </span>
                <div className="seg">
                  {(['easy', 'medium', 'hard'] as Difficulty[]).map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setCustomDiff(d)}
                      className={customDiff === d ? 'on' : undefined}
                    >
                      {t(`difficulty.${d}`)}
                    </button>
                  ))}
                </div>
              </div>

              <AttrChips
                attributes={customAttrs}
                onChange={setCustomAttrs}
                t={t}
              />

              {customAttrsTooFew && (
                <p
                  className="sec-note"
                  data-testid="solo-custom-min-hint"
                  style={{ color: 'var(--danger)' }}
                >
                  {t('multi.custom.minAttrs')}
                </p>
              )}


              <button
                type="button"
                data-testid="solo-custom-start"
                onClick={handleCustomStart}
                disabled={customAttrsTooFew}
                className="btn-p w-full"
              >
                {t('game.customStart')}
              </button>
            </div>
          )}
        </SoloMenu>
      ) : (
        <SoloRound status={status} target={target} guessCount={guesses.length}
          remaining={opStore.remainingGuesses} recorded={attributes === null}
          reset={opStore.resetGame} giveUp={opStore.giveUp}
          replay={() => opStore.startGame(difficulty, attributes)}
          onView={() => setFlashTrigger(n => n + 1)}>
          <div className="flex justify-center">
            <GameSearch onGuess={char => opStore.submitGuess(char.name)} disabled={status !== 'playing'}
              guessedIds={guessedIds} remainingGuesses={opStore.remainingGuesses} />
          </div>
          <GuessTable guesses={guesses} target={target} hideRarity={difficulty === 'hard'}
            displayAttributes={attributes} flashTrigger={flashTrigger} staggerKey={guesses.length} />
        </SoloRound>
      )}
      <Footer />
    </div>
  );
}
