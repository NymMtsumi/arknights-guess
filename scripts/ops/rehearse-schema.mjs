// 发布预检只操作内存中的快照副本。拒绝实时库、侧文件和未验证的名称。
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initSchema } from '../../server/db.js';
import { loadCharacters } from '../../server/characters.js';
import { readiness } from '../../server/services/status.js';

const source = process.argv[2];
if (!/^data\.db\.bak-\d{4}(?:-\d{2}){5}\.\d{3}-[a-f0-9]{8}$/.test(basename(source))) {
  throw new Error('需要已验证的正式快照');
}
const bytes = readFileSync(source);
assert.equal(bytes.subarray(0, 16).toString(), 'SQLite format 3\0');
assert.ok([0x0101, 0x0202].includes(bytes.readUInt16BE(18)));
// SQLite deserialize 仅支持回滚日志格式，只改内存中的副本。
bytes.writeUInt16BE(0x0101, 18);
const db = new Database(bytes);
try {
  loadCharacters();
  initSchema(db);
  assert.equal(db.prepare('SELECT total_changes()').pluck().get(), 0, '禁止在启动时修改业务行');
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.equal(db.pragma('foreign_key_check').length, 0);
  assert.ok(readiness(db).ok);
  console.log('[preflight] schema, integrity, foreign keys, row preservation OK');
} finally {
  clearInterval(db._cleanupInterval);
  db.close();
  bytes.fill(0);
}
