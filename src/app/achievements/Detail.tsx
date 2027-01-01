import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Medal } from '@/components/achievements/Medal';
import { useI18n } from '@/lib/i18n';
import { groups, inscription, rankNames } from '@/lib/achievements/catalog';
import type { Archive, Badge, BadgeId, Proof, Showcase } from '../../../shared/achievements.js';
import s from './archive.module.css';

const botTiers: Record<string, string> = {
  easy: 'bot.tierEasy', medium: 'bot.tierMedium', hard: 'bot.tierHard', nightmare: 'bot.tierNightmare',
};

export function clue(id: BadgeId, en: boolean) {
  if (id === 'istina') return en ? 'The owner of this notebook might be the answer.' : '这本笔记的主人，也会是谜底。';
  if (id === 'silent') return en ? 'Can you leave the question sheet blank?' : '有时，提问栏可以空着。';
  return en ? 'Try again after a rough patch.' : '失利后，再给自己一次机会。';
}

function Evidence({ proof, label }: { proof: Proof; label: string }) {
  const { locale, t } = useI18n();
  const en = locale === 'en';
  const info = [groups[proof.mode][en ? 1 : 0] as string];
  const { mode, difficulty, questions, score } = proof;
  if (difficulty && (mode === 'single' || mode === 'bot')) {
    info.push(mode === 'bot' ? t(botTiers[difficulty]) : t('difficulty.' + difficulty));
  }
  if (questions !== undefined) info.push(en ? questions + ' questions' : questions + ' 次提问');
  if (score) info.push(score.join(' ∶ '));
  if (proof.guesses !== undefined) info.push(en ? proof.guesses + (proof.guesses === 1 ? ' guess' : ' guesses') : proof.guesses + ' 猜');
  info.push(proof.won ? (en ? 'Won' : '获胜') : (en ? 'Played' : '已参与'));
  const date = proof.day ?? new Date(proof.at).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  return (
    <div className={s.evidence}>
      <div><b>{label}</b><time dateTime={proof.day ?? new Date(proof.at).toISOString()}>{date}</time></div>
      <p>{info.join(' · ')}</p>
    </div>
  );
}

export function Progress({ value, goal }: { value: number; goal: number }) {
  return (
    <span className={s.progress}>
      <span aria-hidden="true"><i style={{ width: Math.min(100, value / goal * 100) + '%' }} /></span>
      {Math.min(goal, value)} / {goal}
    </span>
  );
}

interface Props {
  badge: Badge;
  archive: Archive;
  close: () => void;
  saving: boolean;
  update: (selection: Showcase) => Promise<boolean>;
}

export function Detail({ badge, archive, close, saving, update }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [feedback, setFeedback] = useState<'error' | 'saved' | ''>('');
  const { locale } = useI18n();
  const en = locale === 'en';
  const { id, group } = badge;
  const record = archive.unlocks[id];
  const hidden = !record && 'hidden' in badge;
  const words = inscription(id, locale);
  const { pins, title } = archive.showcase;
  const pinned = pins.includes(id);
  const full = !pinned && pins.length >= 3;
  const titled = title === id;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function save(selection: Showcase) {
    setFeedback('');
    setFeedback(await update(selection) ? 'saved' : 'error');
  }
  return (
    <dialog className={s.dialog} ref={dialog} aria-labelledby="medal-name" onCancel={close}
      onClick={event => { if (event.target === dialog.current) close(); }} data-testid="badge-detail">
      <div className={s.detail}>
        <button className={s.close} onClick={close} aria-label={en ? 'Close' : '关闭'}>×</button>
        <div className={s.detailTop} data-tier={badge.tier}>
          <div className={s.largeMedal}>
            <Medal detail badge={badge} locked={!record} gilded={!!record?.gilded} />
          </div>
          <div className={s.rank}>{groups[group][en ? 1 : 0]} · {rankNames[locale][badge.tier]}</div>
          <h2 id="medal-name">{hidden ? (en ? 'Hidden medal' : '隐藏勋章') : words.name}</h2>
          {!hidden && <p>{en ? 'Title' : '称号'} 「{words.title}」</p>}
        </div>
        <div className={s.detailBody}>
          <div>
            <strong>{hidden ? (en ? 'Clue' : '线索') : (en ? 'How to earn' : '解锁条件')}</strong>
            <p>{hidden ? clue(id, en) : words.goal}</p>
            {!record && !hidden && <Progress value={archive.progress[id]} goal={badge.goal} />}
          </div>
          {record && <Evidence label={en ? 'Earned' : '首次解锁'} proof={record.earned} />}
          {'gild' in badge && (
            <div className={s.gild}>
              <strong>✦ {en ? 'Gilding' : '镀层条件'}</strong>
              <p>{words.gild}</p>
              {!record?.gilded && <Progress value={archive.progress[badge.gild]} goal={badge.gildGoal} />}
              {record?.gilded && <Evidence label={en ? 'Gilded' : '获得镀层'} proof={record.gilded} />}
            </div>
          )}
          {record ? (
            <>
              <div className={s.actions}>
                <button data-testid="equip-title" disabled={saving} aria-pressed={titled} onClick={() => save({ pins, title: titled ? null : id })}>
                  {titled ? (en ? 'Remove title' : '卸下称号') : (en ? 'Use title' : '佩戴称号')}
                </button>
                <button data-testid="pin-medal" disabled={saving || full} aria-pressed={pinned}
                  onClick={() => save({ title, pins: pinned ? pins.filter(pin => pin !== id) : [...pins, id] })}>
                  {pinned ? (en ? 'Unpin' : '移出陈列') : (en ? 'Pin medal' : '加入陈列')} · {pins.length}/3
                </button>
              </div>
              <small className={s.feedback} role="status">
                {feedback === 'error' ? (en ? 'Save failed. Try again.' : '保存失败，请重试。')
                  : full ? (en ? 'Unpin a medal from your card to make room.' : '陈列已满，点开名片上的勋章可以移出。')
                  : saving ? (en ? 'Saving…' : '正在保存…')
                  : feedback === 'saved' ? (en ? 'Saved' : '已保存') : ''}
              </small>
            </>
          ) : (
            <Link className={s.play} href={groups[group][2]} prefetch={false}>
              {group === 'journey' ? (en ? 'Choose a game' : '选择玩法') : (en ? 'Play ' + groups[group][1] : '前往' + groups[group][0])} →
            </Link>
          )}
        </div>
      </div>
    </dialog>
  );
}
