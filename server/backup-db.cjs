// 供定时任务及部署脚本调用。只有已验证的快照才能参与轮转。
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { randomUUID } = require('node:crypto');

const DB_PATH = path.join(__dirname, '..', 'data.db');
const BACKUP_DIR = path.dirname(DB_PATH);
const MAX_BACKUPS = 14;
const SNAPSHOT = /^data\.db\.bak-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.\d{3}(?:-[a-f0-9]{8})?$/;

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
  if (process.env.DB_PATH && path.resolve(process.env.DB_PATH) !== DB_PATH) {
    throw new Error('DB_PATH differs from the production data.db path; refusing to rotate backups');
  }
  // 在同一文件系统内生成快照，避免向恢复工具暴露未完成的文件。
  const stage = fs.mkdtempSync(path.join(BACKUP_DIR, '.backup-stage-'));
  const staged = path.join(stage, 'snapshot.db');
  const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 23);
  const filename = `data.db.bak-${ts}-${randomUUID().slice(0, 8)}`;
  try {
    const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
    try {
      await db.backup(staged);
    } finally {
      db.close();
    }
    verify(staged);
    fs.chmodSync(staged, 0o600);
    fs.renameSync(staged, path.join(BACKUP_DIR, filename));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }

  // 仅清理本脚本的正式快照，保留本次快照、手工备份和其他目录。
  const previous = fs.readdirSync(BACKUP_DIR, { withFileTypes: true })
    .filter(f => f.isFile() && SNAPSHOT.test(f.name) && f.name !== filename)
    .map(f => f.name)
    .sort();
  for (const f of previous.slice(0, Math.max(0, previous.length + 1 - MAX_BACKUPS))) {
    fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
    console.log('[backup] deleted old:', f);
  }
  console.log('[backup] OK:', filename);
}

backup().catch(err => {
  console.error('[backup] FAILED:', err.message);
  process.exitCode = 1;
});
