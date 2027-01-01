'use client';

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useI18n } from '@/lib/i18n';
import { getNotice, subscribeRewards } from '@/lib/achievements/client';
import type { Mode } from '../../../shared/achievements.js';

export function RewardNotice({ mode }: { mode: Mode }) {
  const { locale } = useI18n();
  const current = useSyncExternalStore(subscribeRewards, getNotice, () => null);
  const rewards = current?.mode === mode ? current.rewards : null;
  const first = rewards?.gilded[0] ?? rewards?.earned[0];
  const [label, setLabel] = useState<{ key: string; name: string }>();
  const key = locale + first;
  useEffect(() => {
    if (!first) return;
    let active = true;
    import('@/lib/achievements/catalog').then(({ inscription }) => {
      if (active) setLabel({ key, name: inscription(first, locale).name });
    }).catch(() => {}); // 离线也保留结算与入口
    return () => { active = false; };
  }, [first, key, locale]);
  if (!first || !rewards) return null;
  const others = new Set([...rewards.earned, ...rewards.gilded]).size - 1;
  const action = rewards.gilded.length
    ? (locale === 'en' ? 'Gilded' : '勋章镀层') : (locale === 'en' ? 'Medal earned' : '获得勋章');
  return (
    <div role="status" style={{ textAlign: 'center', marginBlock: '6px' }}>
      <Link href={'/achievements?badge=' + first} prefetch={false} className="btn-o" data-testid="achievement-notice"
        style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 5,
          padding: '6px 12px', fontSize: '.85rem', color: 'var(--primary-strong)', textDecoration: 'none' }}>
        <span aria-hidden="true">✦</span> {action} {label?.key === key && label.name}
        {others > 0 && <span>+{others}</span>} <span aria-hidden="true">›</span>
      </Link>
    </div>
  );
}
