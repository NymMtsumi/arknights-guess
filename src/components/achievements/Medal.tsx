import type { Badge } from '../../../shared/achievements.js';
import s from './medal.module.css';

interface Props {
  badge: Badge;
  locked?: boolean;
  gilded?: boolean;
  detail?: boolean;
}

// 按 ID 绑定图案，图鉴重新排序不会串图。
export function Medal({ badge, locked, gilded, detail }: Props) {
  const tile = locked && 'hidden' in badge ? 'secret' : badge.id + (gilded ? '-gold' : '');
  return <span aria-hidden="true" className={s.medal} data-badge={tile}
    data-detail={detail || undefined} data-locked={locked || undefined} />;
}
