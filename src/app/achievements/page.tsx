'use client';

import { useRef, useState } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { useI18n } from '@/lib/i18n';
import { useArchive } from '@/components/achievements/useArchive';
import { Medal } from '@/components/achievements/Medal';
import { groupIds, groups, inscription, rankNames } from '@/lib/achievements/catalog';
import { BADGES, type Archive, type Badge, type BadgeId } from '../../../shared/achievements.js';
import { Detail, Progress, clue } from './Detail';
import { PlayerCard } from './PlayerCard';
import { ShareTicket } from './ShareTicket';
import s from './archive.module.css';

type Group = 'all' | Badge['group'];
type Filter = 'all' | 'earned' | 'locked' | 'gild';

type View = 'album' | 'goals' | 'pairs';

function MedalTile({ badge, archive, view, open }: {
  badge: Badge; archive: Archive; view: View; open: () => void;
}) {
  const { locale } = useI18n();
  const en = locale === 'en';
  const { id } = badge;
  const record = archive.unlocks[id];
  const hidden = !record && 'hidden' in badge;
  const { name, goal, gild } = inscription(id, locale);
  const label = hidden ? (en ? 'Hidden medal' : '隐藏勋章') : name;
  const upgrading = record && !record.gilded && 'gild' in badge;
  const status = record?.gilded ? (en ? 'Gilded' : '已镀层') :
    record ? (en ? 'Earned' : '已解锁') : (en ? 'Locked' : '未解锁');
  return (
    <button className={s.tile} onClick={open} data-id={id} data-earned={!!record}
      aria-label={view === 'goals' ? undefined : label + ' · ' + status}>
      {view === 'pairs' ? <>
        <b>{label}</b>
        <span><Medal badge={badge} />{en ? 'Base' : '普通'}</span>
        <span><Medal badge={badge} gilded />{en ? 'Gilded' : '镀层'}</span>
      </> : <>
        <span className={s.emblem}><Medal badge={badge} locked={!record} gilded={!!record?.gilded} /></span>
        {view === 'album' ? <b><small>{String(BADGES.indexOf(badge) + 1).padStart(2, '0')}</small>{label}</b> :
          <span className={s.copy}>
            <strong>{label} <small>{rankNames[locale][badge.tier]} · {status}</small></strong>
            <span>{hidden ? clue(id, en) : upgrading ? (en ? 'Gild · ' : '镀层 · ') + gild : goal}</span>
            {upgrading ? <Progress value={archive.progress[badge.gild]} goal={badge.gildGoal} /> :
              !record && !hidden && <Progress value={archive.progress[id]} goal={badge.goal} />}
          </span>}
      </>}
    </button>
  );
}

function Collection({ archive, isGuest, saving, update }: Pick<ReturnType<typeof useArchive>, 'isGuest' | 'saving' | 'update'> & { archive: Archive }) {
  const { locale } = useI18n();
  const en = locale === 'en';
  const [share, setShare] = useState(false);
  const [view, setView] = useState<View>('album');
  const [group, setGroup] = useState<Group>('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<BadgeId | null>(() => {
    const id = new URLSearchParams(window.location.search).get('badge');
    return BADGES.find(b => b.id === id)?.id ?? null;
  });
  const panel = useRef<HTMLDivElement>(null);
  const detail = BADGES.find(b => b.id === selected);
  const total = Object.keys(archive.unlocks).length;
  function choose() {
    if (!total) return setSelected('first');
    setShare(false);
    setView('album');
    setFilter('earned');
    setGroup('all');
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'start' });
  }
  function close() {
    if (new URLSearchParams(window.location.search).has('badge')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    setSelected(null);
  }
  function visible(badge: Badge) {
    if (group !== 'all' && group !== badge.group) return false;
    if (view === 'pairs' && !('gild' in badge)) return false;
    const record = archive.unlocks[badge.id];
    if (filter === 'earned') return !!record;
    if (filter === 'locked') return !record;
    if (filter === 'gild') return 'gild' in badge;
    return true;
  }
  const items = BADGES.filter(visible);
  const views = {
    album: en ? 'Album' : '图鉴', goals: en ? 'Goals' : '解锁条件', pairs: en ? 'Gilding' : '镀层对照',
  };
  return (
    <>
      <PlayerCard archive={archive} guest={isGuest} open={setSelected} choose={choose} />
      <div className={s.tabs} ref={panel} tabIndex={-1}>
        <button data-testid="share-tab" aria-pressed={share} onClick={() => setShare(true)}>
          {en ? 'Game ticket' : '战绩乘车券'}
        </button>
        <button data-testid="album-tab" aria-pressed={!share} onClick={() => setShare(false)}>
          {en ? 'Medal book' : '蚀刻章册'}
        </button>
      </div>
      {share ? <ShareTicket key={locale + JSON.stringify(archive.ticket)} ticket={archive.ticket} /> : <>
        <div className={s.controls}>
          <div className={s.views} role="group" aria-label={en ? 'View' : '查看方式'}>
            {(['album', 'goals', 'pairs'] as const).map(key =>
              <button key={key} data-view={key} aria-pressed={view === key} onClick={() => setView(key)}>{views[key]}</button>)}
          </div>
          <div className={s.filters}>
            <select data-testid="group-filter" aria-label={en ? 'Mode' : '按模式筛选'} value={group}
              onChange={e => setGroup(e.target.value as Group)}>
              <option value="all">{en ? 'All modes' : '全部模式'}</option>
              {groupIds.map(id => <option key={id} value={id}>{groups[id][en ? 1 : 0]}</option>)}
            </select>
            <select data-testid="status-filter" aria-label={en ? 'Medal status' : '勋章状态'} value={filter} onChange={e => setFilter(e.target.value as Filter)}>
              <option value="all">{en ? 'All statuses' : '全部状态'}</option>
              <option value="earned">{en ? 'Earned' : '已解锁'}</option>
              <option value="locked">{en ? 'Locked' : '未解锁'}</option>
              <option value="gild">{en ? 'Gildable' : '镀层系列'}</option>
            </select>
          </div>
        </div>
        <section className={s.felt}>
          <div className={s.caption}>
            <h2>{view === 'album' ? (en ? 'Medal collection' : '勋章图鉴') : views[view]}</h2>
            <span>{en ? 'Earned ' : '已获得 '}{total} / {BADGES.length}</span>
          </div>
          {items.length ? <div className={s.grid} data-view={view}>
            {items.map(badge => <MedalTile key={badge.id} badge={badge} archive={archive} view={view} open={() => setSelected(badge.id)} />)}
          </div> :
            <div className={s.empty} role="status">
              <p>{en ? 'No medals match this filter.' : '当前条件下没有勋章。'}</p>
              <button onClick={() => { setFilter('all'); setGroup('all'); setView('album'); }}>{en ? 'Show all' : '查看全部'}</button>
            </div>}
        </section>
      </>}
      {detail && <Detail badge={detail} archive={archive} saving={saving} update={update} close={close} />}
    </>
  );
}

export default function AchievementsPage() {
  const { t, locale } = useI18n();
  const en = locale === 'en';
  const { archive, error, retry, isGuest, saving, update } = useArchive();
  return (
    <div className="page">
      <Header />
      <main className={`page-scroll ${s.paper}`}>
        <div className={s.archive}>
          {archive ? <Collection archive={archive} isGuest={isGuest} saving={saving} update={update} />
            : <div role="status" className={s.empty}>
              <h1>{t('menu.achievements')}</h1>
              <p>{error === 'auth' ? t('profile.sessionExpired') : error ?
                (en ? 'Could not read your archive. Check your connection or browser storage.' : '读取档案失败，请检查网络或浏览器存储权限。') : t('common.loading')}</p>
              {error && <button onClick={retry}>{t('common.refresh')}</button>}
            </div>}
          <details className={s.rules}>
            <summary>{en ? 'How medals work' : '勋章如何获得'}</summary>
            <p>{en ? 'Open a medal to see its goal, wear its title or pin it to your card. Gilding is permanent. Medals have no effect on play or rankings.'
              : '点开勋章查看条件，解锁后可佩戴一个称号、陈列最多三枚勋章。获得的镀层永久保留，成就不影响对战和排名。'}</p>
            <p>{en ? 'Only finished games with at least one guess count. Daily dates use UTC. Practice, custom rooms, Party and Enemy do not count.'
              : '只统计至少猜过一次的已结算对局。每日按题目日期计算，北京时间早上 8 点更新。练习、自建房、派对和敌方单位猜谜暂不计入。'}</p>
            <p>{isGuest ? (en ? 'Guest tickets count known Classic, Duel and Daily outcomes in this browser. Signing in recalculates your account medals from synced games. Local medals and pins are not uploaded.'
              : '游客车票只计本机能确认胜负的单人、多人和每日战绩。游客勋章保存在当前浏览器，清除网站数据会丢失。登录后按已同步的战绩重新计算，游客勋章和陈列设置不会直接上传。')
              : (en ? 'Medals are awarded from saved account history. Older records without the required data cannot unlock some medals.'
                : '按账号已保存的历史战绩补发。缺少必要信息的旧记录无法解锁对应的专项勋章。')}</p>
          </details>
          <Footer />
        </div>
      </main>
    </div>
  );
}
