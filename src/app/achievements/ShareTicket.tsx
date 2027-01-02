import Image from 'next/image';
import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import type { Ticket } from '../../../shared/achievements.js';
import s from './archive.module.css';

export function ShareTicket({ ticket }: { ticket: Ticket }) {
  const { t, locale } = useI18n();
  const en = locale === 'en';
  const [url, setUrl] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { byMode: { single, multi, daily }, wins } = ticket;
  const total = single + multi + daily;
  useEffect(() => {
    let current = true;
    let image = '';
    const timer = setTimeout(() => { if (current) setUrl('error'); }, 15000);
    import('./export-card').then(({ renderTicket }) => renderTicket({ single, multi, daily }, wins, en)).then(blob => {
      if (current) {
        image = URL.createObjectURL(blob);
        setUrl(image);
      }
    }).catch(() => { if (current) setUrl('error'); }).finally(() => clearTimeout(timer));
    return () => { current = false; clearTimeout(timer); if (image) URL.revokeObjectURL(image); };
  }, [attempt, single, multi, daily, wins, en]);
  const score = en ? total + ' games · ' + wins + ' wins' : '累计 ' + total + ' 局 · ' + wins + ' 胜';
  return (
    <div className={s.share} aria-live="polite">
      {url === 'error' ? <p>{en ? 'Could not create ticket. ' : '车票生成失败。'}
        <button onClick={() => { setUrl(''); setAttempt(n => n + 1); }}>{t('common.refresh')}</button></p> :
        url ? <>
          <Image unoptimized width={1440} height={720} src={url} alt={score} />
          <a data-testid="download-card" href={url} download="webag-ticket.png">{en ? 'Save ticket' : '保存乘车券'}</a>
          <p>{en ? 'You can also hold the image to save. No nickname, rank or answer is included.'
            : '也可以长按图片保存。票面不含昵称、排名或谜底。'}</p>
        </> : t('common.loading')}
    </div>
  );
}
