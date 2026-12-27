import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { idle } from '../scripts/ops/idle.mjs';
import { storageIssues } from '../scripts/ops/host-health.mjs';
import { validateRelease } from '../scripts/ops/public-health.mjs';

test('仅在状态完整且所有会话均空闲时允许切换版本', () => {
  const stats = { playing: 0, connections: 0, rooms: 0, partyPlaying: 0, dailyPlaying: 0, parties: 0 };
  assert.equal(idle(stats), true);
  for (const key of Object.keys(stats)) {
    assert.equal(idle({ ...stats, [key]: 1 }), false, key);
    assert.equal(idle({ ...stats, [key]: undefined }), false, key);
  }
  assert.equal(idle({ playing: 0, connections: 0, rooms: 0 }), false);
  assert.equal(idle(null), false);
});

test('HTTP 200、旧进程、错环境、旧网页和数据错配均无法冒充上线成功', () => {
  const api = '1'.repeat(40);
  const web = '2'.repeat(40);
  const dataVersion = 'a'.repeat(64);
  const version = { commit: api, version: api, environment: 'production', dataVersion };
  const health = { ...version, ok: true, db: true, characters: true };
  const input = { build: { commit: web, dataVersion }, version, health, expectedApi: api, expectedWeb: web };
  assert.doesNotThrow(() => validateRelease(input));
  for (const diff of [
    { health: { ok: true } }, { health: { ...health, db: false } }, { health: { ...health, commit: web } },
    { expectedWeb: api }, { expectedApi: web }, { preview: true },
    { build: { commit: web, dataVersion: 'b'.repeat(64) } }, { build: undefined },
  ]) assert.throws(() => validateRelease({ ...input, ...diff }));
});

test('过期、缺失、权限过宽与任务失败都会触发心跳，恢复后清除', {
  skip: process.platform === 'win32' && '生产权限检查使用 POSIX 文件模式',
}, t => {
  const root = mkdtempSync(join(tmpdir(), 'webag-health-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'logs'), { mode: 0o700 });
  mkdirSync(join(root, 'backups'), { mode: 0o700 });
  const hourly = 'backups/hourly-2026-12-25-12-00-00.001-aabbccdd.db';
  const formal = 'data.db.bak-2026-12-25-12-00-00.001-aabbccdd';
  const marker = join(root, 'logs/backup-formal.failed');
  for (const file of ['data.db', '.env', formal, hourly]) writeFileSync(join(root, file), 'test', { mode: 0o600 });
  const check = (minutes = 0) => storageIssues(root, Date.now() + minutes * 60_000).join('\n');
  assert.equal(check(), '');
  assert.match(check(81), /hourly/);
  assert.doesNotMatch(check(81), /formal/);
  assert.match(check(781), /formal/);
  chmodSync(join(root, hourly), 0o644);
  assert.match(check(), /权限/);
  chmodSync(join(root, hourly), 0o600);
  writeFileSync(marker, '');
  assert.match(check(), /任务失败/);
  rmSync(marker);
  assert.equal(check(), '');
  rmSync(join(root, formal));
  assert.match(check(), /formal/);
});
