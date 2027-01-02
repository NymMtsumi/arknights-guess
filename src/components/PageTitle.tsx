'use client';

import { usePathname } from 'next/navigation';
import { useI18n } from '@/lib/i18n';

const routes: Record<string, string> = {
  '/': 'app.home',
  '/game': 'menu.classic',
  '/enemy': 'enemy.title',
  '/daily': 'menu.daily',
  '/bot': 'bot.title',
  '/turtle': 'turtle.title',
  '/party': 'party.title',
  '/multiplayer': 'multi.title',
  '/leaderboard': 'leaderboard.title',
  '/stats': 'stats.title',
  '/achievements': 'menu.achievements',
  '/profile': 'auth.profile',
  '/reset-password': 'reset.title',
  '/verify': 'app.verify',
  '/admin': 'admin.panelTitle',
};

export function PageTitle() {
  const path = usePathname();
  const { t } = useI18n();
  const key = routes[path.replace(/\/$/, '') || '/'];
  if (!key) return null;
  return <title>{t(key) + ' · ' + t('game.nameShort')}</title>;
}
