import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

let count = 0;
function check(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) check(file);
    if (entry.isFile() && /\.[cm]?js$/.test(entry.name)) {
      execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
      count++;
    }
  }
}
for (const dir of ['server', 'scripts', 'shared']) check(dir);
if (!count) throw new Error('未发现需要检查的脚本');
console.log('✓ 已检查 ' + count + ' 个服务端、共享和运维脚本');
