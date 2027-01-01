'use client';

import { useState, useEffect } from 'react';
import { useBrowserValue } from '@/hooks/useBrowserValue';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/lib/i18n';
import { ThemeToggle } from './ThemeToggle';
import { LanguageSwitcher } from './LanguageSwitcher';
import { AuthDialog } from './AuthDialog';
import { isPreview } from '@/config/endpoints';
import { getUser, getServerUrl } from '@/lib/auth';

export function Header() {
  const { t, mounted } = useI18n();
  const preview = mounted && isPreview();
  const router = useRouter();
  const [authOpen, setAuthOpen] = useState(false);
  const [guestName, setGuestName] = useState('');

  const user = useBrowserValue(getUser, null);
  const isLoggedIn = !!user;

  useEffect(() => {
    if (!mounted || isLoggedIn) return;
    const controller = new AbortController();
    fetch(`${getServerUrl()}/api/guest-identity`, { signal: controller.signal })
      .then(res => res.json())
      .then(data => {
        if (data.displayName) setGuestName(data.displayName);
      })
      .catch(() => {}); // Silently fail (aborted requests included)
    return () => controller.abort();
  }, [isLoggedIn, mounted]);

  return (
    <header className="header-bar">
      {/* 左侧：标题 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <Link
          href="/"
          prefetch={false}
          className="no-underline text-[var(--text)] flex items-center gap-2 hover:text-[var(--primary)] transition-colors"
        >
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: '1.125rem',
              fontWeight: 800,
              fontStyle: 'italic',
              letterSpacing: '0.06em',
            }}
          >
            {t('game.nameShort')}
          </span>
        </Link>
      </div>

      {/* 右侧：语言切换 + 主题切换 + Admin + 登录按钮 */}
      <div className="flex items-center gap-4">
        <LanguageSwitcher />
        <ThemeToggle />
        {user?.role === 'admin' && (
          <Link
            href="/admin"
            prefetch={false}
            style={{
              background: 'transparent',
              color: 'var(--text-light)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius)',
              padding: '6px 12px',
              fontSize: '0.85rem',
              fontWeight: 700,
              cursor: 'pointer',
              textDecoration: 'none',
            }}
          >
            ⚙️
          </Link>
        )}
        {!preview && <button
          onClick={() => { if (user) router.push('/profile'); else setAuthOpen(true); }}
          style={{
            background: user ? 'var(--primary-soft)' : 'transparent',
            color: user ? 'var(--primary-strong)' : 'var(--text-light)',
            border: user ? 'none' : '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            padding: '6px 14px',
            fontSize: '0.85rem',
            fontWeight: 700,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {user ? user.username : (guestName || t('auth.login'))}
        </button>}
      </div>

      {!preview && authOpen && <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} />}
    </header>
  );
}
