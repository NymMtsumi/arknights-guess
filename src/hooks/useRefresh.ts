'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * 只用于可取消的读取。筛选条件变化、手动刷新或卸载时中止旧请求。
 * load 由 useCallback 固定，调用方在写入状态前检查 signal.aborted。
 */
export function useRefresh(load: (signal: AbortSignal) => Promise<void>, interval = 0) {
  const active = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    try {
      await load(controller.signal);
    } finally {
      if (active.current === controller) active.current = null;
    }
  }, [load]);

  useEffect(() => {
    // 合并挂载后立即发生的筛选变化，避免开发模式重复发出首个请求。
    let current = true;
    queueMicrotask(() => { if (current) void refresh(); });
    const timer = interval ? setInterval(() => {
      if (!active.current && !document.hidden) void refresh();
    }, interval) : undefined;
    return () => {
      current = false;
      clearInterval(timer);
      active.current?.abort();
    };
  }, [refresh, interval]);

  return refresh;
}
