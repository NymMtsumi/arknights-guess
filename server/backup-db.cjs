// 供定时任务及部署脚本调用。只有已验证的快照才能参与轮转。
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { randomUUID } = require('node:crypto');

const DB_PATH = path.join(__dirname, '..', 'data.db');
const ROOT = path.dirname(DB_PATH);
const hourly = process.argv[2] === '--hourly';
const BACKUP_DIR = hourly ? path.join(ROOT, 'backups') : ROOT;
const MAX_BACKUPS = hourly ? 48 : 14;
// 旧的 cp 副本、手工快照和另一类备份都不参与当前轮转。
const SNAPSHOT = hourly
  ? /^hourly-\d{4}(?:-\d{2}){5}\.\d{3}-[a-f0-9]{8}\.db$/
  : /^data\.db\.bak-\d{4}(?:-\d{2}){5}\.\d{3}(?:-[a-f0-9]{8})?$/;

function verify(file) {
  if (!fs.statSync(file).size) throw new Error('empty snapshot');
  const copy = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const checks = copy.pragma('integrity_check');
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok') {
      throw new Error('snapshot failed integrity_check');
    }
    // 空库也能通过完整性检查，另外核验业务表。不要记录玩家数据。
    copy.prepare('SELECT 1 FROM users LIMIT 1').get();
    copy.prepare('SELECT 1 FROM games LIMIT 1').get();
    if (copy.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('snapshot failed foreign_key_check');
    }
  } finally {
    copy.close();
  }
}

async function backup() {
  if (process.argv.length > 2 && (!hourly || process.argv.length !== 3)) {
    throw new Error('usage: node server/backup-db.cjs [--hourly]');
  }
  if (process.env.DB_PATH && path.resolve(process.env.DB_PATH) !== DB_PATH) {
    throw new Error('DB_PATH differs from the production data.db path; refusing to rotate backups');
  }
  process.umask(0o077);
  if (hourly) {
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { mode: 0o700 });
    if (!fs.lstatSync(BACKUP_DIR).isDirectory()) throw new Error('invalid hourly backup directory');
  }
  // 在同一文件系统内生成快照，避免向恢复工具暴露未完成的文件。
  const stage = fs.mkdtempSync(path.join(BACKUP_DIR, '.backup-stage-'));
  const staged = path.join(stage, 'snapshot.db');
  const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 23);
  const tag = `${ts}-${randomUUID().slice(0, 8)}`;
  const filename = hourly ? `hourly-${tag}.db` : `data.db.bak-${tag}`;
  try {
    const db = new Database(DB_PATH, { readonly: true, fileMustExist: true, timeout: 5000 });
    try {
      await db.backup(staged);
    } finally {
      db.close();
    }
    // 仅主文件会被发布，必须能够脱离 WAL 独立恢复。
    if (fs.existsSync(staged + '-wal') && fs.statSync(staged + '-wal').size > 0) {
      throw new Error('snapshot depends on WAL');
    }
    verify(staged);
    fs.chmodSync(staged, 0o600);
    const fd = fs.openSync(staged, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(staged, path.join(BACKUP_DIR, filename));
    if (process.platform !== 'win32') {
      const dir = fs.openSync(BACKUP_DIR, 'r');
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }

  // 仅清理本脚本的正式快照，保留本次快照、手工备份和其他目录。
  const snapshots = fs.readdirSync(BACKUP_DIR, { withFileTypes: true })
    .filter(f => f.isFile() && SNAPSHOT.test(f.name))
    .map(f => f.name)
    .sort();
  for (const f of snapshots.slice(0, -MAX_BACKUPS)) {
    if (f === filename) continue;
    fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
    console.log('[backup] deleted old:', f);
  }
  console.log('[backup] OK:', filename);
}

backup().catch(err => {
  console.error('[backup] FAILED:', err.message);
  process.exitCode = 1;
});
