import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import styles from './MoreModes.module.css';

const modes = [
  { path: '/bot', label: 'bot.title', hint: 'menu.botHint',
    icon: 'M12 3v4M9 3h6M4 9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM8 12v2m8-2v2M10 17h4M2 12v3m20-3v3' },
  { path: '/turtle', label: 'turtle.title', hint: 'menu.turtleHint',
    icon: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM10 9a2 2 0 1 1 3 1.7l-1 1.1V12m0 2.5v.1' },
  { path: '/enemy', label: 'enemy.menu', hint: 'menu.enemyHint',
    icon: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M12 7l5 5-5 5-5-5z' },
];

export function MoreModes() {
  const { t } = useI18n();
  return (
    <nav className={styles.row} aria-label={t('menu.more')}>
      {modes.map(mode => (
        <Link className={styles.item} key={mode.path} href={mode.path} prefetch={false}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
            <path d={mode.icon} />
          </svg>
          <span><strong>{t(mode.label)}</strong><small>{t(mode.hint)}</small></span>
          <span className={styles.arrow} aria-hidden="true">↗</span>
        </Link>
      ))}
    </nav>
  );
}
