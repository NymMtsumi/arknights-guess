import Link from 'next/link';
import { RewardNotice } from '@/components/achievements/RewardNotice';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { downloadCard, shareCard, shareText } from '@/lib/daily-share';
import type { DailyMark, DailyProgress, DailyResult } from '@/stores/daily-store';
import type { Character } from '@/types/character';
import { DAILY_MAX_GUESSES } from '../../../shared/game-rules.js';
import styles from './daily.module.css';

const marks = {
  won: { path: 'm5 12 4.5 4.5L19 7', label: 'daily.hit' },
  lost: { path: 'M7 7l10 10M7 17 17 7', label: 'daily.miss' },
  skipped: { path: 'm12 5 6 6-6 6m6-6H9q-4 0-4 6', label: 'daily.skipped' },
  empty: { path: 'M9 12h6', label: 'daily.empty' },
  voided: { path: 'M6 6l12 12M6 18 18 6', label: 'daily.timeout' },
  open: { path: 'M12 2v4m0 12v4M2 12h4m12 0h4M9 12h6m-3-3v6', label: 'daily.open' },
};

export function DailyActivity({ date, progress, voided }: { date: string; progress: DailyProgress; voided: boolean }) {
  const { t } = useI18n();
  const { week, streak } = progress;
  if (week?.length !== 7) return null;
  return (
    <section className={styles.activity} aria-label={t('daily.week')}>
      <div className={styles.weekTitle}>
        <h2>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4" /></svg>
          {t('daily.week')}
        </h2>
        <strong data-testid="daily-streak">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2c2 7-6 6-4 12-2-1-3-3-3-5-4 6-1 13 6 13 8 0 11-9 5-15 0 2-1 3-2 4 1-4 0-7-2-9Z" /></svg>
          {streak === 0 && !week[6] && !voided ? t('daily.startStreak') : t('daily.streak', { count: streak })}
        </strong>
      </div>
      <ol className={styles.week}>
        {week.map((mark: DailyMark, index) => {
          const today = index === 6;
          const day = new Date(Date.parse(date) - (6 - index) * 86_400_000).toISOString().slice(0, 10);
          const state = mark ?? (!today ? 'empty' : voided ? 'voided' : 'open');
          const { path, label } = marks[state];
          return (
            <li key={day} data-mark={state} aria-current={today ? 'date' : undefined} title={day + ' · ' + t(label)}>
              <time dateTime={day}>{today ? t('daily.today') : day.slice(5).replace('-', '/')}</time>
              <span aria-hidden="true" className={styles.mark}><svg viewBox="0 0 24 24"><path d={path} /></svg></span>
              <span className={styles.markLabel}>{t(label)}</span>
            </li>
          );
        })}
      </ol>
      <p className={styles.rule}>{t('daily.rule')}</p>
    </section>
  );
}

function SharePanel({ card }: { card: ReturnType<typeof shareCard> }) {
  const { t } = useI18n();
  const [feedback, setFeedback] = useState('');
  const [manual, setManual] = useState('');
  const title = t('game.nameShort') + ' · ' + t('menu.daily');
  async function copy() {
    const text = shareText(card, title);
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('daily.copied');
      setManual('');
    } catch {
      setManual(text);
      setFeedback('daily.manual');
    }
  }
  async function save() {
    try {
      await downloadCard(card, title);
      setFeedback('daily.downloading');
    } catch {
      setFeedback('daily.saveFailed');
    }
  }

  return (
    <section className={styles.share} aria-label={t('daily.share')}>
      <div className={styles.ticket} data-testid="daily-ticket">
        <div className={styles.score}>
          <h2>{t('daily.share')}</h2>
          <strong>{card.score}</strong>
        </div>
        {card.rows.length > 0 && (
          <div className={styles.tiles} aria-hidden="true">
            {card.rows.map((row, i) => (
              <div key={i} data-row={row}>
                {Array.from(row, (cell, j) => <i key={j} data-cell={cell} />)}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className={styles.sharing}>
        <div className={styles.tools}>
          <button type="button" className="btn-o" onClick={copy}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M15 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1" /></svg>
            {t('daily.copy')}
          </button>
          <button type="button" className="btn-o" onClick={save}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></svg>
            {t('daily.save')}
          </button>
        </div>
        <p role="status" className={styles.note}>{t(feedback || 'daily.privacy')}</p>
        {manual && (
          <textarea className={styles.manual} aria-label={t('daily.manual')} value={manual} readOnly
            rows={Math.min(card.rows.length + 3, 6)} onFocus={e => e.currentTarget.select()} />
        )}
      </div>
    </section>
  );
}

export function NextSteps() {
  const { t } = useI18n();
  // 只看战报或保存图片时不预取两个页面，避免刷新时中断尚未完成的请求。
  return (
    <nav className={styles.actions}>
      <Link href="/game" prefetch={false} className="btn-p">{t('daily.practice')} <span aria-hidden="true">→</span></Link>
      <Link href="/leaderboard?mode=daily" prefetch={false} className="btn-o">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0ZM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 2v5m-4 1h8" /></svg>
        {t('daily.viewLeaderboard')}
      </Link>
    </nav>
  );
}

export function DailyReport({ date, result, target }: {
  date: string; result: DailyResult; target?: Character;
}) {
  const { t, locale } = useI18n();
  const { won, guessCount, targetName, grid } = result;
  const card = shareCard(date, won, guessCount, grid);
  const gaveUp = card.mood === 'rest';
  const name = locale === 'en' ? target?.nameEn || targetName : targetName;
  const alias = locale === 'en' ? targetName : target?.nameEn;
  return (
    <article className={styles.outcome} data-testid="daily-report">
      <div className={styles.summary} data-mood={card.mood}>
        <div className={styles.verdict} data-won={won} role="status">
          <span aria-hidden="true"><svg viewBox="0 0 24 24"><path d={won ? marks.won.path : gaveUp ? marks.skipped.path : marks.lost.path} /></svg></span>
          <h1>{won ? t('daily.won') : gaveUp ? t('daily.gaveUp') : t('daily.lost')}</h1>
        </div>
        <p className={styles.attempts}>{t('daily.guesses', { count: guessCount, max: DAILY_MAX_GUESSES })}</p>
        {name && (
          <div className={styles.answer}>
            <span>{t('daily.answer')}</span>
            <strong>{name}</strong>
            {alias && alias !== name && <small>{alias}</small>}
          </div>
        )}
      </div>
      <RewardNotice mode="daily" />
      <SharePanel key={locale} card={card} />
      <NextSteps />
    </article>
  );
}
