// 由 VPS 已有心跳任务调用。只输出故障类别，不输出玩家数据或配置内容。
import { existsSync, lstatSync, readdirSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateRelease } from './public-health.mjs';

export function storageIssues(root, now = Date.now()) {
  const issues = [];
  function inspect(file, directory = false) {
    const stat = lstatSync(join(root, file), { throwIfNoEntry: false });
    if (!stat || !(directory ? stat.isDirectory() : stat.isFile()) ||
        (stat.mode & 0o077) || (!directory && stat.size < 1)) issues.push('文件缺失、为空或权限过宽 ' + file);
    return stat;
  }
  for (const file of ['.env', 'data.db']) inspect(file);
  for (const file of ['data.db-wal', 'data.db-shm', 'backup.log', 'deploy.log']) {
    if (existsSync(join(root, file)) && (lstatSync(join(root, file)).mode & 0o077)) issues.push('权限过宽 ' + file);
  }
  inspect('logs', true);
  inspect('backups', true);
  for (const [kind, folder, pattern, minutes] of [
    ['hourly', 'backups', /^hourly-\d{4}(?:-\d{2}){5}\.\d{3}-[0-9a-f]{8}\.db$/, 80],
    ['formal', '.', /^data\.db\.bak-\d{4}(?:-\d{2}){5}\.\d{3}-[0-9a-f]{8}$/, 780],
  ]) {
    if (existsSync(join(root, 'logs', 'backup-' + kind + '.failed'))) issues.push(kind + ' 备份任务失败');
    const dir = join(root, folder);
    const files = existsSync(dir) ? readdirSync(dir).filter(name => pattern.test(name)).sort() : [];
    const latest = files.at(-1);
    const stat = latest && inspect(join(folder, latest));
    if (!stat || now - stat.mtimeMs > minutes * 60_000 || stat.mtimeMs > now + 60_000) {
      issues.push(kind + ' 快照不存在或时间异常');
    }
  }
  const disk = statfsSync(root);
  if (disk.bavail < disk.blocks / 10 || disk.bavail * disk.bsize < 512 * 1024 * 1024) issues.push('磁盘空间不足');
  return issues;
}

export async function checkService(api, expectedApi, preview = false) {
  const [health, version] = await Promise.all(['/api/health', '/api/version'].map(async path => {
    const result = await fetch(api + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!result.ok) throw new Error(path + ' HTTP ' + result.status);
    return result.json();
  }));
  validateRelease({ health, version, expectedApi, preview });
  return version;
}

async function main() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const issues = storageIssues(root);
  try {
    const local = await checkService('http://127.0.0.1:3001');
    await checkService('http://127.0.0.1', local.commit);
    if (existsSync('/etc/systemd/system/webag-preview.service')) {
      await checkService('http://127.0.0.1/preview', undefined, true);
    }
  } catch (err) { issues.push(err.message); }
  if (issues.length) throw new Error(issues.join(' / '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
