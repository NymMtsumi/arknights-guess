const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Database = require('better-sqlite3');

// Always run the real CLI from an isolated directory, including for regression testing.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'webag-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = path.join(root, 'server', 'backup-db.cjs');
  fs.mkdirSync(path.dirname(script));
  fs.copyFileSync(path.join(__dirname, '../server/backup-db.cjs'), script);
  const source = path.join(root, 'data.db');
  const names = () => fs.readdirSync(root).sort();
  function run(options = {}, args = []) {
    const env = { ...process.env, DB_PATH: '', NODE_PATH: path.dirname(
      path.dirname(require.resolve('better-sqlite3/package.json'))), ...options };
    const result = spawnSync(process.execPath, [script, ...args], { env, cwd: root, encoding: 'utf8', timeout: 20000 });
    assert.ifError(result.error);
    return result;
  }
  function fail(options, args) {
    const before = names();
    const result = run(options, args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /\[backup\] FAILED/);
    assert.doesNotMatch(result.stdout, /\[backup\] OK/);
    assert.deepEqual(names(), before);
  }
  return { root, source, names, run, fail };
}

function seed(source) {
  const db = new Database(source);
  db.pragma('journal_mode = WAL');
  db.pragma('wal_autocheckpoint = 0');
  db.exec('CREATE TABLE users(id INTEGER); CREATE TABLE games(id INTEGER, payload BLOB)');
  db.exec('INSERT INTO users VALUES(27); INSERT INTO games VALUES(99, zeroblob(1048576))');
  return db;
}

test('restore a multi-page snapshot with committed WAL rows but no uncommitted data', t => {
  const { root, source, run, names } = fixture(t);
  const db = seed(source);
  try {
    db.exec('BEGIN; INSERT INTO users VALUES(28)');
    assert.ok(fs.statSync(source + '-wal').size > 0);
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\[backup\] OK/);
    const copies = names().filter(f => f.startsWith('data.db.bak-'));
    assert.equal(copies.length, 1);
    assert.ok(!names().some(n => n.startsWith('.backup-stage-')));
    const restored = path.join(root, 'restore.db');
    fs.copyFileSync(path.join(root, copies[0]), restored);
    const copy = new Database(restored, { readonly: true, fileMustExist: true });
    try {
      assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(copy.prepare('SELECT id FROM users').all(), [{ id: 27 }]);
      assert.equal(copy.prepare('SELECT length(payload) FROM games WHERE id=99').pluck().get(), 1048576);
    } finally { copy.close(); }
  } finally { db.close(); }
});

test('missing database is never silently created', t => fixture(t).fail());
test('unexpected DB_PATH cannot select a different rotation directory', t => {
  const f = fixture(t);
  seed(f.source).close();
  f.fail({ DB_PATH: path.join(f.root, 'other.db') });
});
test('corrupt source cannot publish a snapshot', t => {
  const f = fixture(t);
  fs.writeFileSync(f.source, 'not sqlite');
  f.fail();
});
test('valid SQLite with missing game tables cannot evict earlier backups', t => {
  const f = fixture(t);
  const db = new Database(f.source);
  db.exec('CREATE TABLE users(id INTEGER)');
  db.close();
  pendingCopies(f.root);
  f.fail();
});
test('foreign key violations prevent publication and rotation', t => {
  const f = fixture(t);
  const db = new Database(f.source);
  try {
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE games(uid INTEGER REFERENCES users(id)); INSERT INTO games VALUES(1)');
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally { db.close(); }
  pendingCopies(f.root);
  f.fail();
});
function pendingCopies(root) {
  for (let day = 1; day <= 14; day++) {
    const date = String(day).padStart(2, '0');
    fs.writeFileSync(path.join(root, 'data.db.bak-2020-01-' + date + '-00-00-00.000'), 'old');
  }
}
test('rotate only matching files after verification, keeping 14 snapshots', t => {
  const f = fixture(t);
  seed(f.source).close();
  pendingCopies(f.root);
  fs.writeFileSync(path.join(f.root, 'data.db.bak-manual'), 'manual');
  fs.mkdirSync(path.join(f.root, 'backups'));
  fs.writeFileSync(path.join(f.root, 'backups', 'data.db.20201012-12'), 'separate');
  for (let i = 0; i < 2; i++) {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(f.names().filter(n => /^data\.db\.bak-\d/.test(n)).length, 14);
  assert.ok(!f.names().some(n => /^data\.db\.bak-2020-01-0[12]-/.test(n)));
  assert.equal(fs.readFileSync(path.join(f.root, 'data.db.bak-manual'), 'utf8'), 'manual');
  assert.equal(fs.readFileSync(path.join(f.root, 'backups', 'data.db.20201012-12'), 'utf8'), 'separate');
});

test('小时快照能独立恢复 WAL，轮转 48 份且不影响旧副本和正式快照', t => {
  const f = fixture(t);
  const dir = path.join(f.root, 'backups');
  fs.mkdirSync(dir);
  for (let i = 0; i < 48; i++) {
    const minute = String(i).padStart(2, '0');
    fs.writeFileSync(path.join(dir, 'hourly-2020-01-01-00-' + minute + '-00.000-12345678.db'), 'old');
  }
  const legacy = path.join(dir, 'data.db.20201201-01');
  fs.writeFileSync(legacy, 'legacy');
  pendingCopies(f.root);
  const db = seed(f.source);
  try {
    db.exec('BEGIN; INSERT INTO users VALUES(28)');
    const result = f.run({}, ['--hourly']);
    assert.equal(result.status, 0, result.stderr);
    const files = fs.readdirSync(dir).filter(n => n.startsWith('hourly-')).sort();
    assert.equal(files.length, 48);
    assert.match(files[0], /-00-01-00\.000-/);
    assert.equal(fs.readFileSync(legacy, 'utf8'), 'legacy');
    assert.equal(f.names().filter(n => n.startsWith('data.db.bak-')).length, 14);
    const file = path.join(dir, files.at(-1));
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const restored = path.join(f.root, 'restore.db');
    fs.copyFileSync(file, restored);
    const copy = new Database(restored, { readonly: true, fileMustExist: true });
    try {
      assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(copy.prepare('SELECT id FROM users').all(), [{ id: 27 }]);
    } finally { copy.close(); }
  } finally { db.close(); }
  const before = fs.readdirSync(dir);
  fs.writeFileSync(f.source, 'invalid');
  f.fail({}, ['--hourly']);
  assert.deepEqual(fs.readdirSync(dir), before);
});

test('参数拼写错误不能误触发正式备份', t => {
  const f = fixture(t);
  seed(f.source).close();
  f.fail({}, ['--hour']);
});
