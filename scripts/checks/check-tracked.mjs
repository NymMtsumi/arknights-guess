// 扫描当前树和推送范围内的每次提交，避免同一次推送中先添加后移除的文件漏检。
import { execFileSync } from 'node:child_process';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const restricted = /(?:^|\/)(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|[^/]*\.(?:sqlite3?|db)(?:[-.].*)?|[^/]+\.(?:pem|dpapi|pfx|key)|HANDOFF(?:-[^/]*)?\.md|PROJECT_CREDENTIALS\.md|handover\/.*|backups\/.*|ops-private\/.*|[^/]+\.log)$/i;
const examples = new Set(['.env.example', 'server/.env.example', '.dev.vars.example']);
function check(files) {
  const bad = files.split('\0').filter(path => restricted.test(path) && !examples.has(path));
  if (bad.length) throw new Error('检测到 ' + new Set(bad).size + ' 个数据库、私密配置、日志或备份文件');
}

check(git('ls-files', '-z'));
const before = process.env.BASE_SHA || '';
if (before || process.env.GITHUB_EVENT_NAME === 'push' || process.env.GITHUB_EVENT_NAME === 'pull_request') {
  if (before && !/^[0-9a-f]{40}$/.test(before)) throw new Error('无效基础提交');
  let range;
  if (before && !/^0+$/.test(before)) {
    range = before + '..HEAD';
  } else {
    // 首次推分支检查自 main 分叉以来的全部历史。初次建库则检查到根提交。
    const main = git('for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/main').trim();
    range = main && main !== git('rev-parse', 'HEAD').trim() ? main + '..HEAD' : 'HEAD';
  }
  check(git('log', '--format=', '--name-only', '-z', '--diff-filter=ACMRT', '--no-renames', range));
}
console.log('✓ 已检查 Git 跟踪文件和提交范围');
