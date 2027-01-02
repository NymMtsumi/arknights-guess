'use client';

import { useState } from 'react';

/** 仅为两张超大插图选择静态导出规格，缺图时先试原图，再使用组件的兜底。 */
export function useMenuImage(src: string, width: 320 | 640) {
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const optimized = src.replace(/^\/icons\/(menu-multi|menu-party)\.png$/, '/icons/optimized/$1-' + width + '.webp');
  const current = unavailable === optimized ? src : optimized;
  return {
    image: { src: current, onError: () => current === src ? setMissing(src) : setUnavailable(optimized) },
    failed: missing === src,
  };
}
