'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MoreModes } from '@/components/MoreModes';
import { Header } from '@/components/Header';
import { HeroSection } from '@/components/HeroSection';
import { BirthdayBanner } from '@/components/BirthdayBanner';
import { MenuCard } from '@/components/MenuCard';
import { RulesDialog } from '@/components/RulesDialog';
import { ChangelogDialog } from '@/components/ChangelogDialog';
import { CreditsDialog } from '@/components/CreditsDialog';
import { Footer } from '@/components/Footer';
import { useI18n } from '@/lib/i18n';

export default function HomePage() {
  const { t } = useI18n();
  const [dialog, setDialog] = useState<'rules' | 'news' | 'developers' | 'thanks' | null>(null);
  const close = () => setDialog(null);

  return (
    <div className="page home-page">
      <Header />

      <div className="page-scroll" style={{ paddingTop: 'clamp(22px, 4vw, 44px)' }}>
        {/* 英雄区 */}
        <HeroSection />

        {/* 干员生日横幅。日期判断在组件内，非生日当天渲染 null（不占位）。
            形态是设计稿没覆盖的部分，见 v12-components.css §21.7 开头。 */}
        <BirthdayBanner />

        {/* 大卡片 — 主要游戏入口
            插画与英文副标来自稿子 index-v12.html:923-943；卡色变体类（c-daily 等）
            决定 --mc（v12-components.css §21.4）。
            iconFallback 是稿子 data-fb 的等价物：图片挂掉时退回原来的 emoji。 */}
        <div className="menu-grid" style={{ marginBottom: '16px' }}>
          <MenuCard
            href="/daily"
            icon="/icons/menu-daily.png"
            iconFallback="📅"
            label={t('menu.daily')}
            tag={t('menu.dailyTag')}
            variant="c-daily"
            color="#ff9500"
          />
          <MenuCard
            href="/game"
            icon="/icons/menu-classic.png"
            iconFallback="🎯"
            label={t('menu.classic')}
            tag={t('menu.classicTag')}
            variant="c-classic"
            color="var(--primary)"
          />
          <MenuCard
            href="/multiplayer"
            icon="/icons/menu-multi.png"
            iconFallback="⚔️"
            label={t('menu.multiplayer')}
            tag={t('menu.multiplayerTag')}
            variant="c-multi"
            color="#ff6b6b"
          />
          <MenuCard
            href="/party"
            icon="/icons/menu-party.png"
            iconFallback="🎉"
            label={t('menu.party')}
            tag={t('menu.partyTag')}
            variant="c-party"
            color="#7c5cff"
          />
        </div>

        <MoreModes />

        {/* 底部快捷链接 — 稿子 index-v12.html:949-958 的玻璃胶囊行 */}
        <div className="bottom-bar">
          <Link href="/leaderboard" prefetch={false} className="bchip">
            <span className="enu">🏆</span> {t('menu.leaderboard')}
          </Link>
          <Link href="/stats" prefetch={false} className="bchip">
            <span className="enu">📊</span> {t('menu.stats')}
          </Link>
          <Link href="/achievements" prefetch={false} className="bchip">
            <span className="enu" aria-hidden="true">🏅</span> {t('menu.achievements')}
          </Link>
          <button
            className="bchip"
            onClick={() => setDialog('rules')}
          >
            <span className="enu">📋</span> {t('menu.rules')}
          </button>
          <button
            className="bchip"
            onClick={() => setDialog('news')}
          >
            <span className="enu">📝</span> {t('menu.changelog')}
          </button>
          <button
            className="bchip"
            onClick={() => setDialog('developers')}
          >
            <span className="enu">👨‍💻</span> {t('menu.developers')}
          </button>
          <button
            className="bchip"
            onClick={() => setDialog('thanks')}
          >
            <span className="enu">💚</span> {t('menu.acknowledgements')}
          </button>
          <a
            href="https://github.com/NymMtsumi/arknights-guess"
            className="bchip"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="enu">🐙</span> GitHub
          </a>
          <a
            href="https://space.bilibili.com/1327884464"
            className="bchip"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="enu">📺</span> {t('menu.bilibili')}
          </a>
        </div>
      </div>

      <Footer />

      {dialog === 'rules' && <RulesDialog open onClose={close} />}
      {dialog === 'news' && <ChangelogDialog open onClose={close} />}
      {dialog === 'developers' && <CreditsDialog open onClose={close} type="developers" />}
      {dialog === 'thanks' && <CreditsDialog open onClose={close} type="acknowledgements" />}
    </div>
  );
}
