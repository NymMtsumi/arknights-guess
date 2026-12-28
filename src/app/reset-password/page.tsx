'use client';

import { useState } from 'react';
import { useQueryValue } from '@/hooks/useBrowserValue';
import { resetPassword, clearAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { errorMessage } from '@/lib/error-utils';
import Link from 'next/link';

type Msg = { key: string; params?: Record<string, string> } | { text: string } | null;

export default function ResetPasswordPage() {
  const { t } = useI18n();
  const token = useQueryValue('token');
  const [done, setDone] = useState(false);
  const status = token === null ? 'loading' : !token ? 'error' : done ? 'ok' : 'form';
  const [msg, setMsg] = useState<Msg>(null);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (!password || password.length < 8) {
      setMsg({ key: 'reset.passwordTooShort' });
      return;
    }
    setLoading(true);
    try {
      const result = await resetPassword(token, password);
      setDone(true);
      setMsg(result.message ? { text: result.message } : { key: 'reset.success' });
      // 清除旧登录状态（token_version 已递增，旧 token 失效）
      clearAuth();
    } catch (err) {
      const message = errorMessage(err);
      setMsg(message ? { text: message } : { key: 'reset.failed' });
    } finally {
      setLoading(false);
    }
  };

  const msgText = !token ? t('reset.missingToken') : msg && ('text' in msg ? msg.text : t(msg.key, msg.params));

  return (
    <div className="gate" style={{ maxWidth: 480, margin: '48px auto', position: 'relative', zIndex: 1 }}>
      {status === 'loading' && <p>{t('profile.loading')}</p>}

      {status === 'form' && (
        <div>
          <div className="gic">🔒</div>
          <h2>
            {t('reset.title')}
          </h2>
          <p>
            {t('reset.subtitle')}
          </p>
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column' }}>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder={t('reset.passwordPlaceholder')}
              className="search-input"
              minLength={8}
              maxLength={100}
              autoComplete="new-password"
              autoFocus
            />
            {msgText && (
              <p className="formmsg err">{msgText}</p>
            )}
            <button type="submit" className="btn-p" style={{ marginTop: 14 }} disabled={loading}>
              {loading ? t('auth.processing') : t('reset.submit')}
            </button>
          </form>
        </div>
      )}

      {status === 'ok' && (
        <div>
          <h2 className="alert-ok">✅ {msgText}</h2>
          <p>
            {t('reset.canLoginNow')}
          </p>
          <Link href="/" className="btn-p" style={{ display: 'inline-block', marginTop: 18 }}>{t('reset.goLogin')}</Link>
        </div>
      )}

      {status === 'error' && (
        <div>
          <h2 className="alert-dan">❌ {msgText}</h2>
          <Link href="/" className="btn-o" style={{ display: 'inline-block', marginTop: 18 }}>{t('verify.backHome')}</Link>
        </div>
      )}
    </div>
  );
}
