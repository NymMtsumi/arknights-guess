# 明日方舟 · 干员猜谜

[在线游玩](https://www.arknights-guess.online) · [本地运行](#本地运行) · [测试](#测试) · [更新数据](#更新数据)

输入一名干员，观察职业、阵营、星级等属性的反馈，用下一次猜测缩小范围。猜干员最多有 8 次机会，猜敌方单位有 15 次。想换个思路，可以在海龟汤里先问「是近卫吗？」再点名。

## 玩法入口

| 页面 | 玩法 |
| --- | --- |
| [经典模式](https://www.arknights-guess.online/game) | 猜干员或敌方单位。敌方模式在浏览器内运行，没有独立的服务端排行榜。 |
| [每日挑战](https://www.arknights-guess.online/daily) | 全站共享当天的干员，每天一次，UTC 零点（北京时间 08:00）换题。 |
| [海龟汤](https://www.arknights-guess.online/turtle) | 选属性提问或直接猜名字，两种操作共用次数。 |
| [人机对战](https://www.arknights-guess.online/bot) | 从四档难度中选一档，和根据公开反馈推理的对手比赛。 |
| [多人对战](https://www.arknights-guess.online/multiplayer) | 创建房间或快速匹配，双方同时猜同一个目标。 |
| [派对模式](https://www.arknights-guess.online/party) | 用房间码邀请好友，准备后一起开局。 |

[排行榜](https://www.arknights-guess.online/leaderboard)按模式展示成绩。个人战绩可在[统计页](https://www.arknights-guess.online/stats)查看。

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
| `.env` | `JWT_SECRET`、`SITE_URL`、`ALLOWED_ORIGINS` | 后端启动时读取，已有进程环境变量优先。默认数据库是根目录的 `data.db`。 |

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

访问 [localhost:3000](http://localhost:3000)。如果改了前端端口，同时更新 `SITE_URL` 和 `ALLOWED_ORIGINS`。本地联调请显式配置后端地址，避免多人模式使用线上回退地址。

### 3. 预览静态站点

停掉开发前端，保留后端，执行 `npm run build` 再执行 `npm start`。预览服务从 `out/` 读取静态文件，默认使用 3000 端口。修改后端地址后要重新构建。

## 项目结构

| 路径 | 职责 |
| --- | --- |
| [src/app](src/app)、[src/components](src/components) | Next.js App Router 页面、样式和 React 组件 |
| [src/lib](src/lib)、[src/stores](src/stores)、[src/hooks](src/hooks) | 玩法引擎、Zustand 状态、房间和连接管理 |
| [src/messages](src/messages)、[public/icons](public/icons) | 中英文文案和静态插画，见[资源维护说明](docs/assets.md) |
| [server/index.js](server/index.js)、[server/db.js](server/db.js) | Node.js HTTP 入口、SQLite 初始化与迁移 |
| [server/routes](server/routes)、[server/socket](server/socket) | 账号、成绩、管理接口及 Socket.IO 实时对战 |
| [scripts/data](scripts/data)、[scripts/checks](scripts/checks) | 数据生成与同步、跨端一致性检查 |
| [tests](tests) | 逻辑测试、API 和 Socket.IO 集成测试、Playwright 浏览器测试 |
| [.github/workflows](.github/workflows) | 自动同步数据、审查和部署工作流 |

## 测试

```sh
npm run check       # TypeScript、干员数据、样式、翻译、属性顺序和人机隔离检查
npm run lint        # ESLint
```

全量冒烟测试需要 Bash 和 Playwright Chromium。Windows 可在 Git Bash 中执行。

```sh
npx playwright install chromium
npm run smoke:all
```

冒烟测试会启动临时后端，使用独立测试库，构建一次前端，再运行浏览器用例。默认测试前端端口为 3100，后端为 3101，部分用例还使用相邻端口。**测试会替换 `out/`**，恢复普通本地预览前请重新执行 `npm run build`。

只改了部分功能时，可运行 `npm run smoke:auth`、`npm run smoke:bot-engine` 或 `npm run smoke:multi-reconnect`。单独运行浏览器用例前，需要先构建指向测试后端的前端。完整命令见 [package.json](package.json) 和 [smoke-all.sh](scripts/smoke-all.sh)。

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

前端静态站点由 Cloudflare Pages 构建。后端由 [部署工作流](.github/workflows/deploy.yml)执行冒烟和静态检查，当 `server/`、根目录的 `package.json` 或 `package-lock.json` 发生变更时触发 VPS 部署。两端独立发布，变更请求字段或对战协议时需兼容正在运行的版本。

本地开发请使用独立数据库。不要提交环境文件、SQLite 数据库及其 WAL 文件、备份或内部交接资料。

## 来源与许可

数据来自 [PRTS Wiki](https://prts.wiki) 和 [ArknightsGameData](https://github.com/Kengxxiao/ArknightsGameData)。玩法灵感来自 [Counter-Strikle](https://blast.tv/counter-strikle)，主题配色参考 [弗一把](https://shnlfriberg.online)（[源码](https://github.com/shnlfriberg/csgofriberg)）。

本项目为非官方作品，与鹰角网络无关。代码采用 [MIT 许可证](LICENSE)。《明日方舟》相关角色、美术和游戏数据归原权利人所有，不在代码授权范围内。
