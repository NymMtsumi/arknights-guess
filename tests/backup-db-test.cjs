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
  function run(options = {}) {
    const env = { ...process.env, DB_PATH: '', NODE_PATH: path.dirname(
      path.dirname(require.resolve('better-sqlite3/package.json'))), ...options };
    const result = spawnSync(process.execPath, [script], { env, cwd: root, encoding: 'utf8', timeout: 20000 });
    assert.ifError(result.error);
    return result;
  }
  function fail(options) {
    const before = names();
    const result = run(options);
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
