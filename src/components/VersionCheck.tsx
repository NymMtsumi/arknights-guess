'use client';

import { useEffect, useState } from 'react';
import { getServerUrl, isPreview } from '@/config/endpoints';
import { useI18n } from '@/lib/i18n';

type Release = { commit: string; dataVersion: string };

async function readVersion(url: string, signal: AbortSignal): Promise<Release | null> {
  try {
    const response = await fetch(url, { cache: 'no-store', signal, credentials: 'omit' });
    if (!response.ok) return null;
    const data = await response.json();
    return data.commit && data.dataVersion ? data : null;
  } catch {
    return null;
  }
}

export function VersionCheck() {
  const { t, mounted } = useI18n();
  const [update, setUpdate] = useState(false);
  useEffect(() => {
    let backend: string | undefined;
    let pending: AbortController | undefined;
    // 分开比较前端构建与服务进程。仅更新网页时两个提交号可以不同。
    async function check() {
      if (document.hidden || pending) return;
      pending = new AbortController();
      const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(10_000)]);
      const [site, api] = await Promise.all([
        readVersion('/build.json', signal),
        readVersion(getServerUrl() + '/api/version', signal),
      ]);
      pending = undefined;
      if (signal.aborted) return;
      if (site && (site.commit !== process.env.NEXT_PUBLIC_RELEASE ||
          site.dataVersion !== process.env.NEXT_PUBLIC_DATA_VERSION)) setUpdate(true);
      if (api) {
        const current = api.commit + '/' + api.dataVersion;
        if (backend && current !== backend) setUpdate(true);
        backend = current;
      }
    }
    const startup = setTimeout(check, 1200);
    const timer = setInterval(check, 300_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      pending?.abort();
      clearTimeout(startup);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  return (
    <>
      {mounted && isPreview() && (
        <div role="status" className="text-center text-sm py-1 relative z-10"
          style={{ background: 'var(--primary-soft)', color: 'var(--primary-strong)' }}>
          {t('app.preview')}
        </div>
      )}
      {update && (
        <div role="status" className="fixed inset-x-0 top-0 z-[9999] flex items-center justify-center gap-4 p-3"
          style={{ background: 'var(--primary)', color: 'var(--bg)' }}>
          <button onClick={() => window.location.reload()}>{t('app.refresh')}</button>
          <button onClick={() => setUpdate(false)}>{t('app.dismiss')}</button>
        </div>
      )}
    </>
  );
}
