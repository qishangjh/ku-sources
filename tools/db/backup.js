'use strict';
/**
 * SQLite 原生安全备份与恢复辅助模块。
 *
 * 设计要点：
 * - 备份使用 SQLite 原生 `VACUUM INTO`（在一致快照上写新库文件，不复制正在写入的数据库文件），
 *   先写临时文件、校验 `PRAGMA integrity_check` 后再原子重命名。
 * - 备份文件与运行库分离：默认写入 `dirname(dbPath)/backups`（默认运行库即 `.runtime/backups`），
 *   绝不写入仓库内置种子数据库 `tools/db/data/library.sqlite`。
 * - 备份记录写入 `backup_records` 表（迁移 002 创建；迁移前备份时表尚不存在则跳过记录）。
 * - 恢复前必须二次确认；恢复前先自动创建安全备份，恢复失败保留原数据库。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_KEEP = 20;
const DEFAULT_MAX_AGE_DAYS = 0; // 0 = 不按时间淘汰，只按数量保留

function resolveBackupDir(dbPath, opts = {}) {
  if (opts.backupDir) return path.resolve(opts.backupDir);
  if (process.env.BOOKSOURCE_BACKUP_DIR) return path.resolve(process.env.BOOKSOURCE_BACKUP_DIR);
  return path.join(path.dirname(path.resolve(dbPath)), 'backups');
}

function compactStamp(date = new Date()) {
  return date.toISOString().replace(/[-:.TZ]/g, '').slice(0, 17);
}

function slugReason(reason) {
  const s = String(reason || 'manual').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return s || 'manual';
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sqlString(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

/** 使用 SQLite 原生 VACUUM INTO 在一致快照上生成备份；目标文件必须不存在。 */
function vacuumInto(db, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  db.exec(`VACUUM INTO ${sqlString(destPath)}`);
}

function getTableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
}

function readSchemaVersion(db) {
  try {
    if (getTableNames(db).includes('schema_version')) {
      const row = db.prepare('SELECT version FROM schema_version WHERE id=1').get();
      if (row && Number.isInteger(row.version)) return row.version;
    }
    const uv = db.prepare('PRAGMA user_version').get();
    return uv ? Number(uv.user_version) : 0;
  } catch (_) {
    return 0;
  }
}

/** 打开只读连接检查备份完整性与基本元信息。 */
function inspectBackup(file) {
  if (!fs.existsSync(file)) throw Object.assign(new Error('备份文件不存在：' + file), { code: 'BACKUP_NOT_FOUND' });
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const integrityRows = db.prepare('PRAGMA integrity_check').all();
    const integrity = integrityRows.map((r) => Object.values(r)[0]).join('; ');
    const tables = getTableNames(db);
    let counts = {};
    if (tables.includes('book_sources')) {
      counts.book_sources = db.prepare('SELECT COUNT(*) AS c FROM book_sources').get().c;
      counts.book_groups = tables.includes('book_groups') ? db.prepare('SELECT COUNT(*) AS c FROM book_groups').get().c : null;
    }
    let schemaVersion = 0;
    if (tables.includes('schema_version')) schemaVersion = readSchemaVersion(db);
    else {
      const uv = db.prepare('PRAGMA user_version').get();
      schemaVersion = uv ? Number(uv.user_version) : 0;
    }
    return {
      ok: integrity.toLowerCase() === 'ok',
      integrity,
      tables,
      counts,
      schema_version: schemaVersion,
      bytes: fs.statSync(file).size,
      sha256: sha256File(file),
    };
  } catch (e) {
    return { ok: false, integrity: 'error: ' + String(e.message || e).slice(0, 160), tables: [], counts: {}, schema_version: 0, bytes: fs.existsSync(file) ? fs.statSync(file).size : 0, sha256: null };
  } finally {
    try { db && db.close(); } catch (_) {}
  }
}

function hasBackupTable(db) {
  try {
    return getTableNames(db).includes('backup_records');
  } catch (_) { return false; }
}

function recordBackupMetadata(db, meta) {
  if (!hasBackupTable(db)) return false;
  db.prepare(`
    INSERT OR REPLACE INTO backup_records
      (filename, path, reason, trigger_op, created_at, size_bytes, sha256, schema_version, integrity, counts_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    meta.filename, meta.path, meta.reason || 'manual', meta.trigger_op || '', meta.created_at,
    Number(meta.bytes) || 0, meta.sha256 || '', meta.schema_version ?? null, meta.integrity || 'ok',
    JSON.stringify(meta.counts || {})
  );
  return true;
}

/**
 * 创建原生备份。
 * @returns {{filename:string,path:string,backup_dir:string,reason:string,created_at:string,bytes:number,sha256:string,integrity:string,schema_version:number,counts:object}}
 */
function createBackup({ db, dbPath, backupDir, reason = 'manual', triggerOp = '', keep = DEFAULT_KEEP, maxAgeDays = DEFAULT_MAX_AGE_DAYS, record = true, prune = true } = {}) {
  if (!db) throw new Error('createBackup 需要已打开的 SQLite 连接');
  if (!dbPath || dbPath === ':memory:') throw Object.assign(new Error('内存数据库不支持文件备份'), { code: 'BACKUP_UNSUPPORTED' });
  const dir = resolveBackupDir(dbPath, { backupDir });
  fs.mkdirSync(dir, { recursive: true });
  const createdAt = new Date();
  const filename = `backup-${compactStamp(createdAt)}-${slugReason(reason)}-${crypto.randomBytes(3).toString('hex')}.sqlite`;
  const dest = path.join(dir, filename);
  const tmp = dest + '.tmp-' + process.pid;
  try {
    vacuumInto(db, tmp);
    // 原子落盘前再检查一次完整性
    const inspected = inspectBackup(tmp);
    if (!inspected.ok) throw new Error('备份完整性检查失败：' + inspected.integrity);
    fs.renameSync(tmp, dest);
    const meta = {
      filename,
      path: dest,
      backup_dir: dir,
      reason: String(reason || 'manual').slice(0, 60),
      trigger_op: String(triggerOp || '').slice(0, 60),
      created_at: createdAt.toISOString(),
      bytes: inspected.bytes,
      sha256: inspected.sha256,
      integrity: inspected.integrity,
      schema_version: inspected.schema_version,
      counts: inspected.counts,
    };
    if (record) recordBackupMetadata(db, meta);
    if (prune) pruneBackups({ db, dbPath, backupDir: dir, keep, maxAgeDays, record });
    return meta;
  } catch (e) {
    try { fs.existsSync(tmp) && fs.unlinkSync(tmp); } catch (_) {}
    try { fs.existsSync(dest) && fs.unlinkSync(dest); } catch (_) {}
    throw e;
  }
}

function listBackups({ db = null, dbPath = null, backupDir = null, includeMissing = false } = {}) {
  const dir = dbPath ? resolveBackupDir(dbPath, { backupDir }) : (backupDir ? path.resolve(backupDir) : null);
  let records = [];
  if (db && hasBackupTable(db)) {
    records = db.prepare('SELECT * FROM backup_records ORDER BY created_at DESC, id DESC').all().map((r) => ({
      filename: r.filename,
      path: r.path && fs.existsSync(r.path) ? r.path : (dir ? path.join(dir, r.filename) : r.path),
      reason: r.reason,
      trigger_op: r.trigger_op || '',
      created_at: r.created_at,
      bytes: r.size_bytes,
      sha256: r.sha256,
      schema_version: r.schema_version,
      integrity: r.integrity,
      counts: (() => { try { return JSON.parse(r.counts_json || '{}'); } catch (_) { return {}; } })(),
    }));
  }
  const known = new Set(records.map((r) => r.filename));
  if (dir && fs.existsSync(dir)) {
    // 兼容迁移前备份或尚未登记的文件
    for (const name of fs.readdirSync(dir)) {
      if (!/^backup-.*\.sqlite$/.test(name) || known.has(name)) continue;
      const file = path.join(dir, name);
      const st = fs.statSync(file);
      records.push({
        filename: name, path: file, reason: 'unrecorded', trigger_op: '', created_at: st.mtime.toISOString(),
        bytes: st.size, sha256: null, schema_version: null, integrity: 'unverified', counts: {},
      });
    }
  }
  records.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  records = records.map((r) => ({ ...r, exists: fs.existsSync(r.path) }));
  if (!includeMissing) records = records.filter((r) => r.exists);
  return records;
}

/** 保留策略：按数量保留最新 keep 个，可选按最大天数淘汰；至少保留最新 1 个。 */
function pruneBackups({ db = null, dbPath = null, backupDir = null, keep = DEFAULT_KEEP, maxAgeDays = DEFAULT_MAX_AGE_DAYS, record = true, protectedFiles = [] } = {}) {
  const nKeep = Math.max(1, Number(keep) || DEFAULT_KEEP);
  const ageDays = Number(maxAgeDays) > 0 ? Number(maxAgeDays) : 0;
  const dir = dbPath ? resolveBackupDir(dbPath, { backupDir }) : (backupDir ? path.resolve(backupDir) : null);
  const all = listBackups({ db: record ? db : null, dbPath, backupDir: dir });
  const protectedSet = new Set(protectedFiles);
  const removed = [];
  const cutoff = ageDays ? Date.now() - ageDays * 86400000 : 0;
  all.forEach((b, idx) => {
    const staleByCount = idx >= nKeep;
    const staleByAge = cutoff > 0 && Date.parse(b.created_at) < cutoff;
    if (!staleByCount && !staleByAge) return;
    if (protectedSet.has(b.filename) || b.filename === all[0]?.filename) return;
    try { if (fs.existsSync(b.path)) fs.unlinkSync(b.path); } catch (_) { return; }
    if (record && db && hasBackupTable(db)) {
      try { db.prepare('DELETE FROM backup_records WHERE filename=?').run(b.filename); } catch (_) {}
    }
    removed.push(b.filename);
  });
  return { kept: all.length - removed.length, removed };
}

function resolveBackupPath({ filename, file, backupDir, dbPath }) {
  const dir = dbPath ? path.resolve(resolveBackupDir(dbPath, { backupDir })) : (backupDir ? path.resolve(backupDir) : null);
  const asName = (raw) => {
    const name = String(raw || '').trim();
    if (!name || name !== path.basename(name) || name.includes('..')) {
      throw Object.assign(new Error('备份文件名不合法'), { code: 'BACKUP_PATH_INVALID' });
    }
    if (!dir) throw Object.assign(new Error('缺少备份目录'), { code: 'BACKUP_PATH_INVALID' });
    return path.join(dir, name);
  };
  if (filename !== undefined && filename !== null && filename !== '') return asName(filename);
  const raw = String(file || '').trim();
  if (!raw) return asName('');
  // 仅传文件名时按备份目录解析；显式路径则解析为绝对路径（禁止经由名称做路径穿越）
  if (!path.isAbsolute(raw) && raw === path.basename(raw) && !raw.includes('..')) return asName(raw);
  const abs = path.resolve(raw);
  if (dbPath && dir && !abs.startsWith(dir + path.sep)) {
    throw Object.assign(new Error('备份路径不在备份目录内'), { code: 'BACKUP_PATH_INVALID' });
  }
  return abs;
}

module.exports = {
  DEFAULT_KEEP, DEFAULT_MAX_AGE_DAYS,
  resolveBackupDir, createBackup, listBackups, pruneBackups, recordBackupMetadata,
  inspectBackup, readSchemaVersion, hasBackupTable, resolveBackupPath,
  vacuumInto, sha256File,
};
