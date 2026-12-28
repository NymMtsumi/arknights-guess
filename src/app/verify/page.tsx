'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryValue } from '@/hooks/useBrowserValue';
import Link from 'next/link';
import { getServerUrl, acceptLogin } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

// 保存翻译键，切换语言时不能重复提交一次性验证。
type Msg = { key: string; params?: Record<string, string> } | { text: string } | null;

export default function VerifyPage() {
  const { t } = useI18n();
  const token = useQueryValue('token');
  const request = useRef<{ token: string; result: Promise<Response> } | null>(null);
  const [result, setResult] = useState<{ token: string; ok: boolean; msg: Msg; username?: string } | null>(null);
  const current = result?.token === token ? result : null;
  const status = token === '' ? 'error' : !current ? 'loading' : current.ok ? 'ok' : 'error';
  const msg = current?.msg;
  const username = current?.username;
  const msgText = token === '' ? t('verify.missingToken') : msg && ('text' in msg ? msg.text : t(msg.key, msg.params));

  useEffect(() => {
    if (!token) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (request.current?.token !== token) {
      request.current = { token, result: fetch(getServerUrl() + '/api/verify-email?token=' + encodeURIComponent(token)) };
    }
    request.current.result.then(async response => {
      if (!active) return;
      const data = await response.json();
      if (!active) return;
      if (!response.ok || !data.ok) {
        setResult({ token, ok: false, msg: data.error ? { text: data.error } : { key: 'verify.failed' } });
        return;
      }
      if (data.token) await acceptLogin({ ...data, email_verified: true, role: data.role || 'user' });
      if (!active) return;
      setResult({
        token, ok: true, username: data.username,
        msg: { key: 'verify.emailVerified', params: { email: data.email || '' } },
      });
      if (data.token) timer = setTimeout(() => { window.location.href = '/'; }, 2000);
    }).catch(() => {
      if (active) setResult({ token, ok: false, msg: { key: 'verify.networkError' } });
    });
    return () => { active = false; clearTimeout(timer); };
  }, [token]);

  return (
    <div className="gate" style={{ maxWidth: 480, margin: '48px auto', position: 'relative', zIndex: 1 }}>
      {status === 'loading' && <p>{t('verify.verifying')}</p>}
      {status === 'ok' && (
        <div>
          <h2 className="alert-ok">✅ {msgText}</h2>
          {username && (
            <p>
              {t('verify.accountCreated', { username })}
            </p>
          )}
          <p>
            {t('verify.autoLoginRedirect')}
          </p>
          <Link href="/" className="btn-p" style={{ display: 'inline-block', marginTop: 18 }}>{t('verify.goNow')}</Link>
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
