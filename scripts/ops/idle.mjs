import { pathToFileURL } from 'node:url';

export function idle(stats, legacy = false) {
  const fields = ['playing', 'connections', 'rooms'];
  if (!legacy) fields.push('partyPlaying', 'dailyPlaying', 'parties');
  return fields.every(name => stats?.[name] === 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const response = await fetch('http://127.0.0.1:3001/stats', {
    signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  if (!response.ok) throw new Error('无法确认当前对局状态');
  if (!idle(await response.json(), process.argv[2] === '--legacy')) process.exitCode = 2;
}
