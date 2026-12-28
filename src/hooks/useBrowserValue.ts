'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';

// 静态导出与水合的首帧共用 fallback。之后按浏览器快照读取，避免在 effect 里补渲染。
function subscribe(notify: () => void) {
  window.addEventListener('storage', notify);
  window.addEventListener('webag-setting', notify);
  window.addEventListener('popstate', notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener('webag-setting', notify);
    window.removeEventListener('popstate', notify);
  };
}

export function useBrowserValue<T>(read: () => T, fallback: T): T {
  return useSyncExternalStore(subscribe, read, () => fallback);
}

export function useQueryValue(key: string) {
  return useBrowserValue(() => new URLSearchParams(window.location.search).get(key) ?? '', null);
}

export function useSetting<T extends string>(key: string, read: () => T, fallback: T) {
  const saved = useBrowserValue(read, null);
  const [temporary, setTemporary] = useState<T | null>(null);
  const write = useCallback((value: T) => {
    try {
      localStorage.setItem(key, value);
      setTemporary(null);
      // 同一窗口不会收到自己写入触发的 storage 事件。
      window.dispatchEvent(new Event('webag-setting'));
    } catch {
      setTemporary(value);
    }
  }, [key]);
  return { value: temporary ?? saved ?? fallback, mounted: saved !== null, write };
}
