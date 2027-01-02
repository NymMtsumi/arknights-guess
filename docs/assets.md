# 静态插画

[public/icons](../public/icons) 下的文件按原名发布。替换插画时保留透明背景和原图比例，检查浅色、暗色主题及手机窄屏下的裁切。

| 文件 | 使用位置 |
| --- | --- |
| `menu-classic.png`、`menu-daily.png`、`menu-multi.png`、`menu-party.png` | [首页](../src/app/page.tsx)模式入口，部分对战页面也复用 |
| `result-win.png`、`result-lose.png` | [单局结算](../src/components/GameEndDialog.tsx) |
| `right.png`、`happy.png`、`error.png` | 多人和人机对战的回合、整场结果 |
| `draw-1.png` 至 `draw-5.png` | [平局与超时插画](../src/lib/round-art.ts)，[生日横幅](../src/components/BirthdayBanner.tsx)还复用第二张 |

网站图标由 [make-favicon.py](../scripts/make-favicon.py) 从 `menu-classic.png` 生成。更新源图后，安装 Pillow 并运行 `python scripts/make-favicon.py`，检查 `src/app/favicon.ico`。替换 `draw-2.png` 时还要核对 [横幅样式](../src/app/v12-components.css) 的裁切位置。

## 每日挑战情绪插画

[public/daily](../public/daily) 独立存放透明 WebP。保留首页、站点图标和原有模式的结算素材。每日挑战开始作答后收起插画，结算和导出的战报共用同一张图。

| 场景 | 文件 | 动作 |
| --- | --- | --- |
| 开场 | `curious.webp` | 抬头思考书中的线索 |
| 猜中 | `win.webp` | 眨眼举起金色书签 |
| 用完次数未猜中 | `encourage.webp` | 抱小熊安慰玩家 |
| 主动结束 | `rest.webp` | 放下书，捧茶休息 |

本组造型以 [PRTS 真理初始立绘](https://media.prts.wiki/1/19/%E7%AB%8B%E7%BB%98_%E7%9C%9F%E7%90%86_1.png) 为准。正面朝向观众时，画面右侧是她左眼的金边单片镜与垂链，画面左侧是青色五角星发饰和侧辫。保留圆熊耳、棕色贝雷帽、浅薄荷银发和青色领带，不做水平翻转。其他服装另查[对应立绘](https://prts.wiki/w/真理)。动作可参考[角色资料](https://prts.wiki/w/泰拉大典:角色/真理)和[语音记录](https://prts.wiki/w/真理/语音记录)。

修改后用 `node tests/daily-result-smoke.mjs` 验证，构建方式见 README。检查 320px 宽度下的镜框、星饰、手势和文字，阻止图片加载后仍应能保存无剧透战报。
