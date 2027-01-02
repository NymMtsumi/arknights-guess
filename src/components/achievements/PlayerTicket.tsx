'use client';

import { useEffect, useState } from 'react';
import { apiCall, getUser } from '@/lib/auth';
import { useSetting } from '@/hooks/useBrowserValue';
import { useI18n } from '@/lib/i18n';
import { BADGES, type Archive, type Mode } from '../../../shared/achievements.js';
import s from './ticket.module.css';

const boards = {
  single: ['单人榜', 'Classic'], multi: ['多人榜', 'Duel'], daily: ['每日榜', 'Daily'],
  turtle: ['海龟汤', 'Turtle'], bot: ['人机榜', 'Bot'],
};
const modes = Object.keys(boards) as Mode[];

function Ranking({ username, userId }: { username: string; userId: number }) {
  const en = useI18n().locale === 'en';
  const key = 'webag-board:' + userId;
  const { value: mode, write } = useSetting<Mode>(key, () => {
    try {
      const saved = localStorage.getItem(key) as Mode;
      if (modes.includes(saved)) return saved;
    } catch { /* 仍允许本次切换 */ }
    return 'single';
  }, 'single');
  const [result, setResult] = useState<{ mode: Mode; rank: number | null }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const path = mode === 'daily' ? '/api/daily/leaderboard?limit=100' : '/api/leaderboard?mode=' + mode + '&limit=100';
    let current = true;
    // 两张榜均返回唯一用户名，不能用可能重复的昵称判断名次。
    apiCall<{ leaderboard: { username: string; rank: number }[] }>(path, { signal: controller.signal })
      .then(({ leaderboard }) => {
        if (current) setResult({ mode, rank: leaderboard.find(row => row.username === username)?.rank ?? 0 });
      })
      .catch(() => { if (current) setResult({ mode, rank: null }); })
      .finally(() => clearTimeout(timer));
    return () => { current = false; clearTimeout(timer); controller.abort(); };
  }, [mode, username]);

  const rank = result?.mode === mode ? result.rank : undefined;
  const period = mode === 'daily' ? (en ? 'Today · UTC' : '今日') :
    mode === 'multi' ? (en ? 'All time' : '累计') : (en ? 'All levels' : '全难度');
  return (
    <>
      <select aria-label={en ? 'Leaderboard' : '展示分榜'} data-testid="board" value={mode}
        onChange={event => write(event.target.value as Mode)}>
        {modes.map(id => <option key={id} value={id}>{boards[id][en ? 1 : 0]}</option>)}
      </select>
      <strong aria-live="polite" data-testid="rank">{rank === undefined ? '…' : rank ? '#' + rank : '—'}</strong>
      <small>{rank === null ? (en ? 'Unavailable' : '暂不可用') :
        rank === 0 ? (en ? 'Off top 100' : '未入前百') : period}</small>
    </>
  );
}

export function PlayerTicket({ archive, guest = false, nickname }: { archive: Archive; guest?: boolean; nickname?: string }) {
  const { locale, t } = useI18n();
  const en = locale === 'en';
  const user = guest ? null : getUser();
  const { byMode, registered } = archive.ticket;
  const name = guest ? (en ? 'Guest Doctor' : '游客博士') : nickname || user?.nickname || user?.username;
  return (
    <section className={s.ticket} aria-label={en ? 'Player pass' : '玩家定期券'} data-testid="player-card">
      <div className={s.body}>
        <div className={s.brand}><b>✦ {t('game.nameShort')}</b><span>{en ? 'PLAYER PASS' : '玩家定期券'}</span></div>
        <h2 title={name}>{name}</h2>
        <p>{guest ? (en ? 'On this device' : '本机游客存档') :
          (en ? 'Joined ' : '注册于　') + (registered?.replaceAll('-', '.') ?? '—')}</p>
        <div className={s.totals}>
          <div>{en ? 'Games' : '累计局数'}<b data-testid="game-total">{byMode.single + byMode.multi + byMode.daily}</b></div>
          <div>{en ? 'Medals' : '已完成成就'}<b><span data-testid="earned-total">{Object.keys(archive.unlocks).length}</span> <small>/ {BADGES.length}</small></b></div>
        </div>
      </div>
      <div className={s.stub}>
        {user ? <Ranking key={user.userId} username={user.username} userId={user.userId} /> :
          <><b>{en ? 'Rank' : '排行榜'}</b><strong>—</strong><small>{en ? 'Sign in to rank' : '登录后查看'}</small></>}
      </div>
    </section>
  );
}
