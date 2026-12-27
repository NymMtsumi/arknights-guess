# 静态插画

[public/icons](../public/icons) 下的文件按原名发布。替换插画时保留透明背景和原图比例，检查浅色、暗色主题及手机窄屏下的裁切。

| 文件 | 使用位置 |
| --- | --- |
| `menu-classic.png`、`menu-daily.png`、`menu-multi.png`、`menu-party.png` | [首页](../src/app/page.tsx)模式入口，部分对战页面也复用 |
| `result-win.png`、`result-lose.png` | [单局结算](../src/components/GameEndDialog.tsx) |
| `right.png`、`happy.png`、`error.png` | 多人和人机对战的回合、整场结果 |
| `draw-1.png` 至 `draw-5.png` | [平局与超时插画](../src/lib/round-art.ts)，[生日横幅](../src/components/BirthdayBanner.tsx)还复用第二张 |

网站图标由 [make-favicon.py](../scripts/make-favicon.py) 从 `menu-classic.png` 生成。更新源图后，安装 Pillow 并运行 `python scripts/make-favicon.py`，检查 `src/app/favicon.ico`。替换 `draw-2.png` 时还要核对 [横幅样式](../src/app/v12-components.css) 的裁切位置。
