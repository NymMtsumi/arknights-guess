# WebAG 发布与备份

下面的命令从仓库根目录运行。正式服务使用已有的 SQLite 数据库。新装开发环境时，才在本地示例配置中显式设置 `DB_PATH=./data.db`。生产环境默认库缺失会阻止启动，排查路径和挂载后再操作。

## 验收一次发布

1. 在分支提交并等待 [Actions](../.github/workflows/deploy.yml) 的文件检查、静态检查和完整冒烟。Cloudflare Pages 独立构建网页，分支的后端不会自动部署。
2. 按需在隔离预览环境验证新协议。正式站变更前保留一份已验证的独立快照，核对当前在线版本、可用空间和对局状态。
3. 将经过验证的提交合入 `main`。工作流比较实际运行的后端提交与目标提交。只有前端变化时，保留当前后端进程，网页和接口各自有独立的版本号。
4. 后端发布时，[deploy.sh](../server/deploy.sh) 验证提交属于当前 `main`，拒绝有跟踪文件改动的工作树。在临时目录安装生产依赖，在线备份，在独立内存副本中试运行数据库初始化，检查零业务行变更、完整性和外键。
5. 服务等待连接、房间、多人、派对和每日对局归零，短暂暂停新对局并再次核对。最长等待约一小时，超时或状态不可读时停止发布。重启后检查本机服务和反向代理，失败则回退代码与依赖，保留实时库。
6. 等待公网验收完成。只有部署请求被受理时，尚不能确认版本已经切换。

```sh
npm run health
npm run health -- --web "$WEB_SHA" --backend "$API_SHA" --attempts 6 --interval 10
npm run health -- --preview
```

`WEB_SHA` 和 `API_SHA` 为完整的目标提交号。检查覆盖首页、`/build.json`、`/api/health`、`/api/version`、干员数据摘要和 Engine.IO WebSocket 握手。VPS 另可执行 `bash scripts/health-check.sh` 检查 PM2、Nginx、目录权限、磁盘和备份新鲜度。

发布演练使用 `bash tests/deploy-rehearsal.sh`，在 Linux 临时仓库模拟忙碌、备份失败、未提交修改、验收失败、成功切换和重复请求。演练不需要连接生产环境。

## 隔离预览

Pages 项目的分支域名和每次构建的独立域名都把 HTTP、轮询和 WebSocket 发往同一个 `/preview` 服务。不同预览分支共享该服务。游客测试期间使用独立房间，不在预览页输入真实账号信息。预览数据库仅驻留内存，重启后数据清空。

- 服务以 systemd 动态用户运行，只监听 `127.0.0.1:3102`。安装包只含后端、共享规则和依赖清单，禁止复制正式环境文件、邮件凭据或玩家数据。
- Nginx 在相关虚拟主机的 `server` 块内引用 [预览配置](../server/preview/nginx.conf)，移除请求中的 Cookie 和 Authorization，屏蔽响应中的 Set-Cookie。变更前备份原配置，执行 `nginx -t` 成功后再重载。
- 仅在运维人员审阅过的完整提交上执行 [安装脚本](../server/preview/install.sh)。脚本拒绝有连接或对局的预览实例，保留旧版本以便切换失败时回退。禁止把任意分支推送直接接入 VPS 安装命令。

```sh
# 在可信的 VPS 仓库中，使用已核验并且本地可解析的完整提交
bash server/preview/install.sh "$REVIEWED_SHA"
npm run health -- --preview --backend "$REVIEWED_SHA"

# 在已安装 Playwright 的开发机运行，PREVIEW_SITE 为完整 Pages 预览源地址，无尾斜线
node tests/preview-smoke.mjs "$PREVIEW_SITE"
```

浏览器验收会在预览服务里创建临时房间，让两个独立游客建房、加入、猜测并看到对方更新。脚本拒绝正式站地址，检查每个浏览器的轮询和 WebSocket 都使用预览路径。

## SQLite 快照

运行 [备份工具](../server/backup-db.cjs) 时，使用与既有任务相同的锁。它从 WAL 模式的在线库生成独立副本，在临时目录检查完整性、外键和关键表，确认不依赖外部 WAL 后原子发布。

```sh
umask 077
mkdir -p logs
flock -w 90 logs/backup.lock timeout 240 node server/backup-db.cjs --hourly
flock -w 90 logs/backup.lock timeout 240 node server/backup-db.cjs
```

| 类别 | 文件 | 保留与预警 |
| --- | --- | --- |
| 小时 | `backups/hourly-*.db` | 保留 48 份，超过 80 分钟预警 |
| 正式 | `data.db.bak-*` | 保留 14 份，发布备份也计入，超过 13 小时预警 |
| 发布前独立副本 | 仓库外受限目录中的 `snapshot.db` | 单独保管，避开两类轮转 |

现有小时任务整点执行，正式任务在 UTC 03:07 和 15:07 执行。轮转只匹配指定格式的新文件。早期直接复制的旧库可能漏掉 WAL 中已提交的记录，不能仅凭 `integrity_check` 通过就认定数据齐全。运行 `node --test tests/backup-db-test.cjs` 可重现这一差异。

取独立副本时，只复制**已完成并验证的快照**，不要单独复制运行中的 `data.db`。副本应记录 SHA-256、快照时间、用户数、对局数和最大对局 ID，目录权限为 `0700`，文件权限为 `0600`。避免在仓库、普通下载目录、聊天或 CI 日志中保存明文。

## Windows 加密副本

使用 PowerShell 7.4+、Windows OpenSSH 和支持 `sqlite3.Connection.deserialize` 的 Python。事先独立核验 SSH 主机密钥。`$Server` 是 SSH 目标，`$Snapshot` 是已完成副本的绝对路径，`$Hash` 是 VPS 上对同一文件计算的 SHA-256。

```powershell
./scripts/ops/protect-backup.ps1 -Server $Server -Snapshot $Snapshot -Sha256 $Hash
$file = Join-Path $env:LOCALAPPDATA "WebAG\Backups\snapshot-$Hash.dpapi"
./scripts/ops/protect-backup.ps1 -Verify $file
```

脚本在内存中核验传输摘要，用当前 Windows 账户的 DPAPI 加密到仓库外，再解密到独立内存库检查完整性、外键和业务计数。`-Verify` 不写明文，也不会改动线上数据库。**该操作按需执行，Windows 副本不随 VPS 定时任务自动更新**。持有文件也需要可用的原 Windows 账户密钥才能恢复。

实际恢复生产数据需另行确认恢复点、停写窗口和可能损失的新写入。先保留当前数据库及配套 WAL、SHM，在隔离环境验证副本与业务记录。常规服务回滚只回退代码和依赖。

## 日常排查

- 现有每分钟心跳检查本机和代理、预览服务、磁盘、权限、最新备份及失败标记。连续三次失败写入 `logs/ALERT`，恢复后清除。先检查 `logs/heartbeat.log`、`logs/backup-*.failed` 和 `deploy.log`，分享时隐去敏感数据。
- [数据同步工作流](../.github/workflows/data-sync.yml) 的独立健康检查从 GitHub 网络探测正式站和预览站。其运行随现有同步时刻，外部通知取决于仓库订阅设置。
- `npm run db:plan` 在内存中构造 67,000 局数据，对照排行榜查询结果、覆盖索引和中位耗时。耗时受机器和缓存影响，结果一致与索引命中由断言验证。

## 可选日志轮转

[logrotate 模板](../scripts/ops/webag-logrotate.conf) 只包含部署、备份、心跳和一个 PM2 应用的两份日志。将 `@WEBAG_ROOT@`、`@PM2_HOME@` 替换为部署目录及 PM2 根目录的绝对路径，`@PM2_APP@` 替换为进程名。先核对系统和 PM2 没有重复管理这些文件，使用 `logrotate --debug` 验证替换后的规则。模板不会随应用发布自动安装。

沿用系统已有的执行周期。每次检查时超过 32 MiB 才轮转，每个文件保留 8 份压缩副本。`copytruncate` 保留进程当前打开的日志文件和权限，复制到截断之间极短时间内写入的行可能丢失。数据库快照和报警标记不参与轮转。
