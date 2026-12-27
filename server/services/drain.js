import { statSync } from 'node:fs';

const marker = new URL('../../logs/restarting', import.meta.url);

// 发布脚本只在对局归零后短暂设置，防止复查与重启间又开一局。
// 超时自动失效，避免发布脚本异常退出后阻断游戏。
export function draining() {
  if (process.env.APP_PREVIEW === '1' || process.env.WEBAG_TEST === '1') return false;
  const stat = statSync(marker, { throwIfNoEntry: false });
  return !!stat && Date.now() - stat.mtimeMs < 90_000;
}
