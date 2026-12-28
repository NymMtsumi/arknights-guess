import type { Metadata } from "next";
import Script from "next/script";
import { Providers } from "./providers";
import { HistoryInit } from "@/components/HistoryInit";
import "./globals.css";

export const metadata: Metadata = {
  description: "根据属性线索猜明日方舟干员或敌方单位。支持每日挑战、人机对战、海龟汤和多人房间。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // 静态导出时固定皮肤标识，仅主题和语言随后由客户端恢复。
  return (
    <html lang="zh-CN" data-ui="v12" data-theme-ready="" suppressHydrationWarning>
      <body className="ui-v12">
        {/* 首次绘制前恢复主题。保持与 use-theme.ts 的旧主题迁移规则一致。 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem('ui-theme');var t=s==='light'?'light':(s==='blast'||s==='blast-wine')?'blast':(window.matchMedia&&window.matchMedia('(prefers-color-scheme:light)').matches?'light':'blast');document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t==='light'?'light':'dark';document.documentElement.style.background=t==='light'?'#f3f0ea':'#0c1517';}catch(e){document.documentElement.dataset.theme='blast';document.documentElement.style.background='#0c1517';}})()`,
          }}
        />
        <div className="aurora" aria-hidden="true" />
        <div className="grid-lines" aria-hidden="true" />
        <div className="motes" aria-hidden="true">
          <i className="m m1" /><i className="m m2" /><i className="m m3" /><i className="m m4" />
          <i className="m m5" /><i className="m m6" /><i className="m m7" /><i className="m m8" />
        </div>
        <Script id="redirect-pages-dev" strategy="beforeInteractive">
          {`if(location.hostname==='arknights-guess.pages.dev')location.replace('https://www.arknights-guess.online'+location.pathname+location.search)`}
        </Script>
        <HistoryInit />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
