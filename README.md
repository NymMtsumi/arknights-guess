# 明日方舟 · 干员猜谜

[在线游玩](https://www.arknights-guess.online) · [本地运行](#本地运行) · [测试](#测试) · [更新数据](#更新数据) · [发布与备份](docs/operations.md)

输入一名干员，观察职业、阵营、星级等属性的反馈，用下一次猜测缩小范围。猜干员最多有 8 次机会，猜敌方单位有 15 次。想换个思路，可以在海龟汤里先问「是近卫吗？」再点名。

## 玩法入口

| 页面 | 玩法 |
| --- | --- |
| [经典模式](https://www.arknights-guess.online/game) | 选择干员题库和难度，也可自定义要比较的属性。自定义局不计入战绩。 |
| [敌方猜谜](https://www.arknights-guess.online/enemy) | 猜敌方单位，题库只在进入此页时加载。仅在浏览器内运行。 |
| [每日挑战](https://www.arknights-guess.online/daily) | 全站共享当天的干员，每天一次，UTC 零点（北京时间 08:00）换题。 |
| [海龟汤](https://www.arknights-guess.online/turtle) | 选属性提问或直接猜名字，两种操作共用次数。 |
| [人机对战](https://www.arknights-guess.online/bot) | 从四档难度中选一档，和根据公开反馈推理的对手比赛。 |
| [多人对战](https://www.arknights-guess.online/multiplayer) | 创建房间或快速匹配，双方同时猜同一个目标。 |
| [派对模式](https://www.arknights-guess.online/party) | 用房间码邀请好友，准备后一起开局。 |

[排行榜](https://www.arknights-guess.online/leaderboard)按模式展示成绩。个人战绩可在[统计页](https://www.arknights-guess.online/stats)查看。

经典和多人对局保存时如果断网，未确认的记录会留在这个浏览器里。请在同一浏览器重新登录原账号补传，补传前不要清除站点数据。每日挑战由服务端单独结算。

### 每日挑战

- 每道题最多猜 8 次，隐藏稀有度。至少猜一次并完成结算就会计入连续参与，未猜中也算。直接放弃会结束今天的挑战，中断连续参与。
- 近七天足迹按换题时间划分，连续参与可以超过七天。当天尚未结算时保留截至昨天的连续天数。账号按登录身份统计，游客依赖当前浏览器保存的标识。
- 结算后可以复制战报或保存 PNG。分享内容只有站名、挑战日期、分数、反馈色块和每日入口。刷新可恢复战报，旧记录缺少完整日志时只展示分数。详细猜测记录仅在本次结算页面提供。
- 游客在提交前取得标识。请保留浏览器站点数据，以便刷新后找回进度。如果提交后没收到回执，点「同步进度」读取服务端状态。跨过换题时间后，旧题的提交不会消耗新题的次数。

### 推理档案

从首页、统计页或个人资料进入 `/achievements`。蚀刻章册有 36 枚勋章，其中 6 枚可以镀层，3 枚带隐藏条件。可以按玩法或状态筛选，在图鉴、解锁条件和镀层对照之间切换。点开勋章能查看获得记录、佩戴一个称号或陈列最多三枚勋章。勋章不影响游戏规则和排名。

- **玩家定期券**显示注册日期、累计局数和已完成的成就数。账号可在票根选择一个分榜，选择按账号记在当前浏览器。榜单只公布前 100 名，每日榜只统计当天的胜局。未上榜和网络不可用会分别提示。
- **战绩乘车券**按单人、多人、每日统计局数、胜场与胜率。切换至该页才加载插画，在浏览器内生成 1440 × 720 PNG，可下载或长按保存。二维码仅指向官网，票面不含昵称、账号标识、排名或谜底。游客只统计本机能确认胜负的战绩。
- 经典、每日挑战、海龟汤、人机和标准多人对战计入档案。对局需要完成结算且至少猜过一次。人机和海龟汤仍不计入个人总战绩。
- 每日挑战按题目日期统计。累计参与 7 天可获得「七日书签」，连续参与 7 天可为它镀层。中断后保留已获得的勋章和镀层。
- 游客进度只存在当前浏览器。首次读取时会从可见的本机历史补发，进入每日挑战时还会读取已有足迹。缺失的猜测次数或胜负不会被推测。清除站点数据会删除本机档案。
- 登录后，服务端按归属该账号的已保存战绩补发，再按新增记录更新。游客战绩继续走已有的登录同步流程，未上传的本机记录和陈列设置不会直接转成账号成就。

## 本地运行

使用 Node.js 22 和 npm。以下命令都在仓库根目录执行。根目录锁文件包含前后端依赖，正常开发只需安装一次。安装时 `better-sqlite3` 会编译原生模块，需要 Python 和 C++ 编译工具链。

### 1. 安装依赖并配置本地地址

```sh
npm ci
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

复制 [`.env.example`](.env.example) 为根目录的 `.env.local`，复制 [`server/.env.example`](server/.env.example) 为**根目录的 `.env`**。把上面生成的随机值填到 `.env` 的 `JWT_SECRET`。保留已有的本地配置，勿提交密钥。

| 文件 | 本地设置 | 何时生效 |
| --- | --- | --- |
| `.env.local` | `NEXT_PUBLIC_WS_URL=http://localhost:3001` | Next.js 启动或构建时读取。HTTP 和 Socket.IO 共用这个地址。 |
| `.env` | `JWT_SECRET`、`SITE_URL`、`ALLOWED_ORIGINS`、`DB_PATH` | 后端启动时读取，进程环境变量优先。本地示例用 `DB_PATH=./data.db` 创建独立开发库。 |

本地试玩无需邮件服务。要验证注册和找回密码流程，请填写 SMTP 配置。只在可以公开的前端变量上使用 `NEXT_PUBLIC_` 前缀。

### 2. 分别启动后端和前端

```sh
# 终端 A
npm run server
```

打开 [后端健康检查](http://localhost:3001/api/health)，确认 `ok` 和 `db` 均为 `true`。

```sh
# 终端 B
npm run dev
```

访问 [localhost:3000](http://localhost:3000)。如果改了前端端口，同时更新 `SITE_URL` 和 `ALLOWED_ORIGINS`。本地页面默认连接 `localhost:3001`。更改后端端口时，同步修改 `.env.local`。

### 3. 预览静态站点

停掉开发前端，保留后端，执行 `npm run build` 再执行 `npm start`。预览服务从 `out/` 读取静态文件，默认使用 3000 端口。修改后端地址后要重新构建。

## 项目结构

| 路径 | 职责 |
| --- | --- |
| [src/app](src/app)、[src/components](src/components) | Next.js App Router 页面、样式和 React 组件 |
| [src/lib](src/lib)、[src/stores](src/stores)、[src/hooks](src/hooks) | 玩法引擎、Zustand 状态、房间和连接管理 |
| [src/lib/stats](src/lib/stats) | 本地战绩、迁移确认、历史去重、服务端同步 |
| [src/app/styles](src/app/styles) | 按功能拆分的样式。`globals.css` 和 `v12-components.css` 控制导入顺序 |
| [shared/game-rules.js](shared/game-rules.js) | 定时、人数、猜测次数与属性顺序等前后端共用常量 |
| [shared/achievements.js](shared/achievements.js)、[档案服务](server/services/achievements.js)、[档案页](src/app/achievements) | 共用成就规则、账号回填、勋章陈列与名片导出 |
| [src/messages](src/messages)、[public/icons](public/icons) | 中英文文案和静态插画，见[资源维护说明](docs/assets.md) |
| [server/index.js](server/index.js)、[server/db.js](server/db.js) | Node.js HTTP 入口、SQLite 初始化与迁移 |
| [server/routes](server/routes)、[server/socket](server/socket) | 账号、成绩、管理接口及 Socket.IO 实时对战 |
| [server/database](server/database)、[server/services](server/services) | 排行榜查询和索引、服务就绪检查、预览权限与重启保护 |
| [server/preview](server/preview)、[scripts/ops](scripts/ops) | 隔离预览服务，部署检查、备份与恢复演练 |
| [scripts/data](scripts/data)、[scripts/checks](scripts/checks) | 数据生成与同步、跨端一致性检查 |
| [tests](tests) | 逻辑测试、API 和 Socket.IO 集成测试、Playwright 浏览器测试 |
| [.github/workflows](.github/workflows) | 自动同步数据、审查和部署工作流 |

## 测试

```sh
npm run check       # TypeScript、干员数据、样式、翻译、属性顺序和人机隔离检查
npm run lint -- --max-warnings=0
npm run check:contrast
npm run check:sort
npm run db:plan     # 只在内存中比较合成数据的排行榜结果与执行计划
```

全量冒烟测试需要 Bash 和 Playwright Chromium。Windows 可在 Git Bash 中执行。

```sh
npx playwright install chromium
npm run smoke:all
```

冒烟测试会启动临时后端，使用独立测试库，构建一次前端，再运行浏览器用例。默认测试前端端口为 3100，后端为 3101，部分用例还使用相邻端口。**测试会替换 `out/`**，恢复普通本地预览前请重新执行 `npm run build`。

登录同步和每日结算可用 `node --test tests/history-test.mjs tests/daily-report-test.mjs` 离线验证。前端构建指向 `http://localhost:3101` 后，运行 `node tests/daily-result-smoke.mjs` 检查战报、分享、断网恢复和跨日保护，运行 `node tests/daily-recovery-smoke.mjs` 检查快速输入、首次丢包和标签页同步。Linux 下执行 `bash tests/deploy-rehearsal.sh` 可在临时仓库模拟发布、阻断和回滚。

只改了部分功能时，可运行 `npm run smoke:auth`、`npm run smoke:bot-engine` 或 `npm run smoke:multi-reconnect`。单独运行浏览器用例前，需要先构建指向测试后端的前端。完整命令见 [package.json](package.json) 和 [smoke-all.sh](scripts/smoke-all.sh)。

成就规则和账号归属可用 `node --test tests/achievements-test.mjs tests/history-test.mjs` 离线验证。前端构建指向测试端口后，运行 `npm run smoke:achievements` 检查账号回填、游客结算、窄屏、陈列和 PNG 下载。安装了 WebKit 后可追加 `-- --webkit`。

## 更新数据

干员同步使用 Python 3.12。先预览增量，确认后再写入。

```sh
npm run data:sync:dry
npm run data:sync
npm run data:check
```

- 干员表分别供前端打包和后端运行时读取。`src/data/characters.json` 与 `server/characters.json` 必须逐字节一致。**新增干员只追加，不重排**，每日挑战按候选池索引选题。
- [自动同步](.github/workflows/data-sync.yml)检查上游更新。遇到缺失的职业映射，先查 [maps.py](scripts/data/maps.py)，再预览增量。
- 敌方单位单独更新。运行 `node scripts/data/build-enemy-data.js` 会从 PRTS 重新生成 `src/data/enemy-characters.json`。使用本地原始数组时，将其放在 `scripts/data/enemy_data.json` 并加上 `--local`。

## 发布与数据安全

Cloudflare Pages 构建静态页面。分支预览站的 HTTP、轮询和 WebSocket 都使用 `/preview` 下的独立游客服务，数据保存在内存中，服务重启后清空。预览站关闭账号、真实邮件、管理与部署接口。

[部署工作流](.github/workflows/deploy.yml)检查分支推送和拉取请求。`main` 的全部检查通过后，工作流比对在线后端版本，只有服务端、共享规则、运行依赖或相关运维脚本变化才发布后端。前后端独立发布，接口变更需要兼容旧客户端。验收以公网实际返回的构建版本、数据摘要和 WebSocket 握手为准。

运行 `npm run health` 或 `npm run health -- --preview` 检查线上服务。备份、恢复验证、预览安装与回滚流程见[运维说明](docs/operations.md)。本地开发使用独立数据库。请勿提交密钥、玩家数据、数据库文件、备份或内部交接资料。

## 来源与许可

数据来自 [PRTS Wiki](https://prts.wiki) 和 [ArknightsGameData](https://github.com/Kengxxiao/ArknightsGameData)。玩法灵感来自 [Counter-Strikle](https://blast.tv/counter-strikle)，主题配色参考 [弗一把](https://shnlfriberg.online)（[源码](https://github.com/shnlfriberg/csgofriberg)）。

本项目为非官方作品，与鹰角网络无关。代码采用 [MIT 许可证](LICENSE)。《明日方舟》相关角色、美术和游戏数据归原权利人所有，不在代码授权范围内。
