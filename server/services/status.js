import { execFileSync } from 'node:child_process';
import { getAllCharacters, getDataVersion } from '../game-engine.js';
import { jsonResponse } from '../utils.js';

function releaseCommit() {
  // 只在启动时读取，工作区更新后、旧进程还没退出时仍报告旧版本。
  const archive = process.env.WEBAG_RELEASE;
  if (archive && /^[a-f0-9]{40}$/.test(archive)) return archive;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
  } catch {
    return 'local';
  }
}

export const commit = releaseCommit();
const headers = { 'Cache-Control': 'no-store' };

export function versionInfo() {
  return {
    version: commit,
    commit,
    dataVersion: getDataVersion(),
    environment: process.env.APP_PREVIEW === '1' ? 'preview' : 'production',
  };
}

export function readiness(db) {
  let database = false;
  try {
    // 空库也能就绪，但缺表、字段缺失或无法读取必须报警。
    db.prepare('SELECT id, token_version, banned_at FROM users ORDER BY id DESC LIMIT 1').get();
    db.prepare('SELECT id, user_id, mode, guess_log, question_count FROM games ORDER BY id DESC LIMIT 1').get();
    database = db.pragma('foreign_keys', { simple: true }) === 1;
  } catch {
    database = false;
  }
  const characters = getAllCharacters().length > 0 && !!getDataVersion();
  return { ok: database && characters, db: database, characters };
}

export function gameStats(io, rooms, partyRooms, daily) {
  const playing = pool => {
    let count = 0;
    for (const room of pool.values()) if (room.started && !room.finished) count++;
    return count;
  };
  return {
    connections: io.engine.clientsCount,
    rooms: rooms.size,
    playing: playing(rooms),
    parties: partyRooms.size,
    partyPlaying: playing(partyRooms),
    dailyPlaying: daily(),
  };
}

export function sendHealth(res, db) {
  const health = readiness(db);
  return jsonResponse(res, { ...health, ...versionInfo() }, health.ok ? 200 : 503, headers);
}

export function sendVersion(res) {
  return jsonResponse(res, versionInfo(), 200, headers);
}
