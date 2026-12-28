'use client';

import { useState, useEffect, useCallback } from 'react';
import { useBrowserValue } from './useBrowserValue';
import { getUser, getServerUrl } from '@/lib/auth';

const NICK_KEY = 'liyiba-nickname';
const MAX_LENGTH = 12; // Fix M4-6: 与 lobby 对齐（派对模式 12 字上限）

function loadNick(): string {
  if (typeof window === 'undefined') return '';
  try { return localStorage.getItem(NICK_KEY) || ''; } catch { return ''; }
}

function saveNick(n: string) {
  if (typeof window === 'undefined') return; // Fix: SSR guard
  try { localStorage.setItem(NICK_KEY, n); } catch { /* ignore */ }
}

/**
 * 玩家名管理 hook。
 * 多人和派对模式共用：localStorage 持久化 + 认证用户回退 + 游客身份 API 回退。
 *
 * @returns playerName — 当前名字（最多 12 字）
 * @returns setPlayerName — 受控输入更新（不持久化）
 * @returns savePlayerName — 受控输入 + 持久化
 */
export function usePlayerName(preferStored = true) {
  const initial = useBrowserValue(() => {
    const user = getUser();
    const name = (preferStored && loadNick()) || user?.nickname || user?.username || '';
    return preferStored ? name.slice(0, MAX_LENGTH) : name;
  }, null);
  const [typed, setPlayerName] = useState<string | null>(null);
  const [guest, setGuest] = useState('');
  const playerName = typed ?? (initial || guest);

  useEffect(() => {
    if (initial !== '' || typed !== null) return;
    const controller = new AbortController();
    fetch(getServerUrl() + '/api/guest-identity', { signal: controller.signal })
      .then(res => res.json())
      .then(({ displayName }) => {
        if (!controller.signal.aborted && typeof displayName === 'string') {
          setGuest(preferStored ? displayName.slice(0, MAX_LENGTH) : displayName);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [initial, preferStored, typed]);

  /** 持久化名字并更新 state */
  const savePlayerName = useCallback((name: string) => {
    const trimmed = name.trim().slice(0, MAX_LENGTH);
    setPlayerName(trimmed);
    saveNick(trimmed);
  }, []);

  return { playerName, setPlayerName, savePlayerName };
}
