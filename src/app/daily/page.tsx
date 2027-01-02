'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { GameSearch } from '@/components/GameSearch';
import { GuessTable } from '@/components/GuessTable';
import { useDailyStore } from '@/stores/daily-store';
import { useBrowserValue } from '@/hooks/useBrowserValue';
import { useI18n } from '@/lib/i18n';
import { getServerUrl, getPlayerKey, getToken } from '@/lib/auth';
import { findCharacterByName } from '@/lib/game-engine';
import characters from '@/data/characters.json';
import type { Character } from '@/types/character';
import { DAILY_MAX_GUESSES } from '../../../shared/game-rules.js';
import { DailyActivity, DailyReport, NextSteps } from './DailyReport';
import styles from './daily.module.css';

function ResetClock({ resetAt }: { resetAt: number }) {
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now);
  const initDaily = useDailyStore(s => s.initDaily);
  const remaining = Math.ceil((resetAt - now) / 1000);
  const expired = remaining <= 0;
  useEffect(() => {
    if (expired) return;
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [expired]);
  if (expired) return <button className="btn-p" onClick={initDaily}>{t('daily.newDay')}</button>;
  const parts = [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60];
  return (
    <div className={styles.clock}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" /></svg>
      <span>{t('daily.nextReset')}</span>
      <strong role="timer">{parts.map(n => String(n).padStart(2, '0')).join(':')}</strong>
    </div>
  );
}

function DailyBoard() {
  const { t } = useI18n();
  const { guesses, remainingGuesses, submitGuess, pending, error, initDaily } = useDailyStore();
  const [confirming, setConfirming] = useState(false);
  const guessedIds = useMemo(() => new Set(guesses.map(g => g.character.id)), [guesses]);
  const locked = error === 'profile.sessionExpired' || error === 'daily.unconfirmed';

  useEffect(() => {
    const controller = new AbortController();
    const sendHeartbeat = () => {
      const pk = getPlayerKey();
      if (!pk) return;
      fetch(getServerUrl() + '/api/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerKey: pk }),
        signal: controller.signal,
      }).catch(() => {});
    };
    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 30_000);
    return () => {
      clearInterval(interval);
      controller.abort();
    };
  }, []);

  return (
    <>
      <div className={styles.playbar}>
        {!guesses.length && (
          <div className={styles.intro}>
            <h1>{t('daily.instruction')}</h1>
            <p>{t('daily.tip')}</p>
          </div>
        )}
        <div className={styles.controls} aria-busy={pending}>
          <div className={styles.remaining} data-low={remainingGuesses <= 3} role="status">
            {t('game.guessesLeft', { count: remainingGuesses })}
            <div aria-hidden="true">
              {Array.from({ length: DAILY_MAX_GUESSES }, (_, i) => <i key={i} data-left={i < remainingGuesses} />)}
            </div>
          </div>
          <GameSearch
            onGuess={submitGuess}
            pending={pending}
            disabled={locked || confirming}
            guessedIds={guessedIds}
            remainingGuesses={remainingGuesses}
            placeholder={t('daily.search')}
          />
          <button className="btn-o btn-dan" disabled={locked || pending || confirming} onClick={() => setConfirming(true)}>
            {t('game.giveUp')}
          </button>
        </div>
        {confirming && (
          <div className={styles.confirm} role="group" aria-label={t('game.giveUp')}>
            <p>{t('daily.confirm')}</p>
            <button className="btn-o" onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
            <button className="btn-o btn-dan" disabled={locked || pending}
              onClick={() => { setConfirming(false); void submitGuess(null); }}>{t('daily.confirmGiveUp')}</button>
          </div>
        )}
        {error && (
          <div className={styles.error} role="alert">
            <span>{t(error)}</span>
            <button className="btn-o" onClick={initDaily}>{t('daily.sync')}</button>
          </div>
        )}
        {!confirming && !error && (
          <div className={styles.legend}>
            <span>{t('daily.match')}</span><span>{t('daily.close')}</span><span>{t('daily.wrong')}</span>
          </div>
        )}
      </div>
      <GuessTable guesses={guesses} target={null} hideRarity staggerKey={guesses.length} />
    </>
  );
}

export default function DailyPage() {
  const { t } = useI18n();
  const { status, dailyDate, resetAt, progress, guesses, result, error, initDaily, clearDaily } = useDailyStore();
  const token = useBrowserValue(getToken, null);
  const target = result?.targetName ? findCharacterByName(characters as Character[], result.targetName) : undefined;

  useEffect(() => {
    void initDaily();
    function syncGuest(e: StorageEvent) {
      if (!getToken() && (e.key === 'player_key' || e.key === null)) void initDaily();
    }
    window.addEventListener('storage', syncGuest);
    return () => {
      window.removeEventListener('storage', syncGuest);
      clearDaily();
    };
  }, [initDaily, clearDaily, token]);

  return (
    <div className="page">
      <Header />
      <main className="page-scroll" key={status === 'completed' ? 'result' : 'board'}>
        <div className={'view-daily ' + styles.wrap} data-playing={status === 'playing'}>
          {status === 'loading' && (
            <div className="gate" role="status"><div className="spin" />{t('common.loading')}</div>
          )}
          {status === 'error' && (
            <div role="alert" className={styles.gate}>
              <p>{t(error || 'common.error')}</p>
              <button className="btn-p" onClick={initDaily}>{t('common.retry')}</button>
            </div>
          )}
          {dailyDate && (
            <div className={styles.mast}>
              <Link className={styles.back} href="/" prefetch={false} aria-label={t('game.back')} title={t('game.back')}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7" /></svg>
              </Link>
              <div className={styles.identity}>
                <strong>{t('menu.daily')}</strong>
                <time dateTime={dailyDate}>{dailyDate}</time>
              </div>
              {status !== 'expired' && <ResetClock key={resetAt} resetAt={resetAt} />}
            </div>
          )}
          {status === 'playing' && <DailyBoard />}
          {status === 'expired' && (
            <div className={styles.gate} role="status">
              <p>{t('daily.expired')}</p>
              <button className="btn-p" onClick={initDaily}>{t('daily.newDay')}</button>
            </div>
          )}
          {status === 'voided' && (
            <div className={styles.gate}>
              <h1>{t('daily.alreadyPlayed')}</h1>
              <p>{t('daily.voided')}</p>
              <NextSteps />
            </div>
          )}
          {status === 'completed' && result && <DailyReport date={dailyDate} target={target} result={result} />}
          {progress && status !== 'expired' && (status !== 'playing' || !guesses.length || progress.week.some(Boolean)) && (
            <DailyActivity progress={progress} date={dailyDate} voided={status === 'voided'} />
          )}
          {status === 'completed' && guesses.length > 0 && guesses.length === result?.guessCount && (
            <details className={styles.review}>
              <summary>{t('daily.review')}</summary>
              <GuessTable guesses={guesses} target={target || null} hideRarity />
            </details>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
