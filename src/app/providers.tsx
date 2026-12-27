'use client';

import { I18nProvider } from '@/lib/i18n';
import { VersionCheck } from '@/components/VersionCheck';
import { AnnouncementPopup } from '@/components/AnnouncementPopup';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider>
      <VersionCheck />
      <AnnouncementPopup />
      {children}
    </I18nProvider>
  );
}
