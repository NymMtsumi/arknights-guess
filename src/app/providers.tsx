'use client';

import { I18nProvider } from '@/lib/i18n';
import { PageTitle } from '@/components/PageTitle';
import { VersionCheck } from '@/components/VersionCheck';
import { AnnouncementPopup } from '@/components/AnnouncementPopup';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider>
      <PageTitle />
      <VersionCheck />
      <AnnouncementPopup />
      {children}
    </I18nProvider>
  );
}
