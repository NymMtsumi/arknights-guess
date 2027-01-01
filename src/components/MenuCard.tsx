'use client';

import { useMenuImage } from './use-menu-image';
import Image from 'next/image';
import Link from 'next/link';

interface Props {
  href: string;
  icon: string;
  iconFallback: string;
  label: string;
  tag: string;
  color: string;
  variant: string;
}

export function MenuCard({ href, icon, iconFallback, label, tag, color, variant }: Props) {
  const { image, failed } = useMenuImage(icon, 320);
  return (
    <Link href={href} prefetch={false} className={'menu-card ' + variant}
      style={{ '--menu-color': color } as React.CSSProperties}>
      <span className={failed ? 'menu-icon' : 'menu-icon has-img'} aria-hidden="true">
        {failed ? iconFallback : (
          <Image className="artimg" {...image} alt="" width={120} height={120} />
        )}
      </span>
      <span className="menu-title">{label}</span>
      <span className="menu-tag">{tag}</span>
    </Link>
  );
}
