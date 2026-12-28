'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { RulesDialog } from '@/components/RulesDialog';
import { useI18n } from '@/lib/i18n';

interface Props {
  enemy?: boolean;
  title: string;
  description: string;
  children: ReactNode;
}

export function SoloMenu({ enemy = false, title, description, children }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [rules, setRules] = useState(false);

  return (
    <>
      <main className="page-scroll">
        <div className="seg">
          <button aria-pressed={!enemy} className={enemy ? undefined : 'on'}
            onClick={() => { if (enemy) router.push('/game'); }}>
            🎯 {t('menu.classic')}
          </button>
          <button aria-pressed={enemy} className={enemy ? 'on' : undefined}
            onClick={() => { if (!enemy) router.push('/enemy'); }}>
            ⚔️ {t('enemy.menu')}
          </button>
        </div>
        <div className="panel-hd" style={{ marginTop: 'clamp(20px, 3vw, 32px)' }}>
          <div>
            <h1>{title}</h1>
            <p className="sub">{description}</p>
          </div>
        </div>
        {children}
        <div className="bar-actions" style={{ justifyContent: 'center' }}>
          <button onClick={() => router.push('/')} className="btn-o">{t('game.back')}</button>
          <button onClick={() => setRules(true)} className="btn-o">{t('menu.rules')}</button>
        </div>
      </main>
      <RulesDialog open={rules} onClose={() => setRules(false)} />
    </>
  );
}
