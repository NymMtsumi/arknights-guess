'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import zhCN from '@/messages/zh-CN.json';
import en from '@/messages/en.json';

export type Locale = 'zh-CN' | 'en';

const translations: Record<Locale, Record<string, string>> = {
  'zh-CN': zhCN,
  'en': en,
};

interface I18nContextType {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  mounted: boolean;
}

const I18nContext = createContext<I18nContextType>({
  locale: 'zh-CN',
  setLocale: () => {},
  t: (key: string) => key,
  mounted: false,
});

const STORAGE_KEY = 'ui-locale';

function getStoredLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'zh-CN' || stored === 'en') return stored;
  } catch { /* ignore */ }
  // 检测浏览器语言
  if (typeof navigator !== 'undefined') {
    const navLang = navigator.language;
    return navLang.startsWith('zh') ? 'zh-CN' : 'en';
  }
  return 'zh-CN';
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // ⚠️ 初次渲染必须用 SSR 的默认值（zh-CN），不能在 useState 初始化式里读 localStorage。
  // 静态导出时服务端渲染的是 zh-CN；客户端若在首次渲染就读出 'en'，
  // 两棵树对不上 → React #418（hydration 失败），且会**在每个页面**出现：
  // 只要 English 用户刷新一次，localStorage 里就存着 'en'。
  // 换成固定初值后，由下面这个 effect 在挂载后再切到存储的语言，
  // 配合 context 暴露的 mounted 标志，需要抗闪动的组件（LanguageSwitcher / ThemeToggle）
  // 可以等挂载完成再渲染。
  const [locale, setLocaleState] = useState<Locale>('zh-CN');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const stored = getStoredLocale();
    document.documentElement.lang = stored;
    setLocaleState(stored);
    setMounted(true);
  }, []);

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    try { localStorage.setItem(STORAGE_KEY, newLocale); } catch { /* ignore */ }
    document.documentElement.lang = newLocale === 'zh-CN' ? 'zh-CN' : 'en';
  }, []);

  const t = useCallback((key: string, params?: Record<string, string | number>): string => {
    const template = translations[locale]?.[key];
    if (!template) {
      // 回退到英文
      const enTemplate = translations['en']?.[key];
      if (!enTemplate) return key;
      return interpolate(enTemplate, params);
    }
    return interpolate(template, params);
  }, [locale]);

  const value = useMemo(() => ({ locale, setLocale, t, mounted }), [locale, setLocale, t, mounted]);

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  );
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(params[key] ?? `{{${key}}}`));
}

export function useI18n() {
  return useContext(I18nContext);
}
