'use client';

import { useEffect, useRef, useState } from 'react';
import { useBrowserValue } from '@/hooks/useBrowserValue';
import { AuthError, getPlayerKey, getToken, getUser } from '@/lib/auth';
import { GUEST_PREFIX, readArchive, saveShowcase, type Archive, type Showcase } from '@/lib/achievements/client';

function owner() {
  return getToken() ?? (getUser() ? 'expired' : 'guest:' + (getPlayerKey() ?? ''));
}

interface Snapshot {
  owner: string;
  archive?: Archive;
  error?: 'auth' | 'load';
}

export function useArchive() {
  const session = useBrowserValue(owner, null);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const request = ++generation.current;
    let active = true;
    const timer = setTimeout(() => controller.abort(), 12000);
    readArchive(controller.signal).then(archive => {
      if (request === generation.current && !controller.signal.aborted) setSnapshot({ owner: session, archive });
    }).catch(err => {
      if (active && request === generation.current) {
        setSnapshot({ owner: session, error: err instanceof AuthError || session === 'expired' ? 'auth' : 'load' });
      }
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [session, refresh]);
  useEffect(() => {
    const reload = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(GUEST_PREFIX)) setRefresh(n => n + 1);
    };
    window.addEventListener('storage', reload);
    return () => window.removeEventListener('storage', reload);
  }, []);

  async function update(selection: Showcase) {
    if (!session || owner() !== session || saving) return false;
    const request = ++generation.current;
    setSaving(true);
    try {
      const archive = await saveShowcase(selection);
      if (owner() !== session || request !== generation.current) return false;
      setSnapshot({ owner: session, archive });
      return true;
    } catch { return false; }
    finally { setSaving(false); }
  }

  const current = snapshot?.owner === session ? snapshot : undefined;
  return {
    archive: current?.archive, error: current?.error, isGuest: session?.startsWith('guest:') ?? false,
    saving, update, retry: () => setRefresh(n => n + 1),
  };
}
