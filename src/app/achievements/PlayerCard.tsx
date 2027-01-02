import Image from 'next/image';
import { useI18n } from '@/lib/i18n';
import { Medal } from '@/components/achievements/Medal';
import { PlayerTicket } from '@/components/achievements/PlayerTicket';
import { inscription } from '@/lib/achievements/catalog';
import { BADGES, type Archive, type BadgeId } from '../../../shared/achievements.js';
import s from './archive.module.css';

interface Props {
  archive: Archive;
  guest: boolean;
  open: (id: BadgeId) => void;
  choose: () => void;
}

export function PlayerCard({ archive, guest, open, choose }: Props) {
  const { locale, t } = useI18n();
  const en = locale === 'en';
  const { pins, title } = archive.showcase;
  const total = Object.keys(archive.unlocks).length;
  const gilded = Object.values(archive.unlocks).filter(item => item?.gilded).length;
  return (
    <>
      <div className={s.head}>
        <div>
          <span>✦ ISTINA’S NOTEBOOK</span>
          <h1>{t('menu.achievements')}</h1>
          <button onClick={title ? () => open(title) : choose} data-testid="current-title">
            {title ? '★ ' + inscription(title, locale).title : total ? (en ? 'Choose a title' : '挑选称号') :
              (en ? 'Your first medal' : '解锁第一枚勋章')}
          </button>
        </div>
        <Image unoptimized src="/achievements/train.webp" alt="" width={930} height={423} />
      </div>
      <div className={s.hero}>
        <PlayerTicket archive={archive} guest={guest} />
        <section className={s.felt}>
          <div className={s.caption}>
            <h2>{en ? 'On display' : '勋章陈列'}</h2>
            <span>{en ? gilded + ' gilded' : '已镀层 ' + gilded + ' 枚'}</span>
          </div>
          <div className={s.slots}>
            {[0, 1, 2].map(i => {
              const id = pins[i];
              const badge = BADGES.find(b => b.id === id);
              return badge ? (
                <button key={id} data-pin={id} onClick={() => open(id)}>
                  <span><Medal badge={badge} gilded={!!archive.unlocks[id]?.gilded} /></span>
                  <b>{inscription(id, locale).name}</b>
                </button>
              ) : (
                <button key={i} onClick={choose} aria-label={(en ? 'Choose medal ' : '选择勋章 ') + (i + 1)}>
                  <span className={s.plus} aria-hidden="true">＋</span>
                  <b>{en ? 'Add' : '待陈列'}</b>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}
