'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import { inscription } from '@/lib/achievements/catalog';
import { BADGES, type Archive } from '../../../shared/achievements.js';
import { PlayerTicket } from './PlayerTicket';
import { Medal } from './Medal';

export function ProfileShowcase({ nickname, archive }: { nickname: string; archive?: Archive }) {
  const { t, locale } = useI18n();
  const { title, pins } = archive?.showcase ?? { title: null, pins: [] };
  return (
    <div style={{ marginBlock: 16 }}>
      {archive && <PlayerTicket archive={archive} nickname={nickname} />}
      <Link href="/achievements" prefetch={false} data-testid="profile-showcase"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: 14, marginBlock: 16,
          border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card-soft)', textDecoration: 'none' }}>
        <span style={{ minWidth: 0 }}>
          <small style={{ color: 'var(--text-sec)' }}>{t('menu.achievements')}</small>
          <strong style={{ display: 'block', color: 'var(--primary-strong)' }}>
            {title ? inscription(title, locale).title : (locale === 'en' ? 'Choose a title' : '选择称号')}
          </strong>
        </span>
        <span style={{ display: 'flex', alignItems: 'center', color: 'var(--text-sec)' }}>
          {pins.map(id => {
            const badge = BADGES.find(b => b.id === id);
            return badge && <span key={id} role="img" aria-label={inscription(id, locale).name}
              style={{ width: 'clamp(30px, 9vw, 46px)' }} title={inscription(id, locale).name}>
              <Medal badge={badge} gilded={!!archive?.unlocks[id]?.gilded} />
            </span>;
          })}
          <span aria-hidden="true">›</span>
        </span>
      </Link>
    </div>
  );
}
