'use strict';
/**
 * 正式 SQLite Migration 机制。
 *
 * 规则：
 * - 版本化迁移文件位于 ./migrations/NNN_*.js，按 version 升序执行；已应用迁移的 checksum 不允许变化。
 * - schema_migrations 记录每次执行状态（running/applied/failed）与耗时、错误、迁移前备份路径；
 *   schema_version 表与 PRAGMA user_version 同步维护当前版本。
 * - 每个迁移在单个事务内执行（BEGIN IMMEDIATE），失败完整回滚并写入 failed 状态后安全停止，不执行后续迁移。
 * - 已有用户表的数据库在首次迁移 / 升级前自动执行原生备份；备份失败则拒绝迁移。
 * - 禁止覆盖/重置用户数据库：迁移只做增量升级，不删除数据；新库从空库逐版本建表。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createBackup, recordBackupMetadata } = require('./backup');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

class MigrationError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'MigrationError';
    this.code = info.code || 'MIGRATION_FAILED';
    this.version = info.version ?? null;
    this.name_ = info.name || null;
    this.applied = info.applied || [];
    this.backupPath = info.backupPath || null;
  }
}

/**
 * 迁移文件的规范 checksum：统一按 LF 换行计算，避免 Windows core.autocrlf=true
 * 将仓库中的 LF 文件检出为 CRLF 后与种子库/CI（LF）记录的 checksum 不一致。
 */
function fileChecksum(file) {
  return contentChecksum(fs.readFileSync(file).toString('utf8').replace(/\r\n/g, '\n'));
}

function rawFileChecksum(file) {
  return contentChecksum(fs.readFileSync(file));
}

function contentChecksum(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function loadMigrations(dir = MIGRATIONS_DIR) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => /^\d+_.*\.js$/.test(f)).sort();
  const list = [];
  for (const file of files) {
    const full = path.join(dir, file);
    const mod = require(full);
    if (!mod || !Number.isInteger(mod.version) || typeof mod.up !== 'function') {
      throw new MigrationError(`迁移文件格式非法：${file}（需要导出 version 与 up(db, ctx)）`, { code: 'MIGRATION_FILE_INVALID' });
    }
    list.push({ ...mod, file: full, filename: file, checksum: fileChecksum(full), checksumRaw: rawFileChecksum(full) });
  }
  list.sort((a, b) => a.version - b.version);
  const seen = new Set();
  for (const m of list) {
    if (seen.has(m.version)) throw new MigrationError(`迁移版本重复：${m.version}`, { code: 'MIGRATION_DUPLICATE_VERSION' });
    seen.add(m.version);
  }
  return list;
}

function tableNames(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
}

function ensureMetaTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      execution_ms INTEGER,
      error TEXT,
      backup_path TEXT
    );
    CREATE TABLE IF NOT EXISTS schema_version (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const row = db.prepare('SELECT version FROM schema_version WHERE id=1').get();
  if (!row) {
    const applied = db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations WHERE status='applied'").get().v || 0;
    db.prepare('INSERT INTO schema_version (id, version, updated_at) VALUES (1, ?, ?)').run(applied, new Date().toISOString());
  }
}

function readCurrentVersion(db) {
  const row = db.prepare('SELECT version FROM schema_version WHERE id=1').get();
  return row ? Number(row.version) || 0 : 0;
}

/**
 * 执行待应用迁移。
 * 可传入 options.migrations 供测试注入失败迁移；否则读取 migrations 目录。
 */
function runMigrations(db, options = {}) {
  const {
    dbPath = null,
    migrationsDir = MIGRATIONS_DIR,
    migrations: injected = null,
    backupDir = null,
    backupBefore = true,
    logger = null,
  } = options;

  const list = (injected || loadMigrations(migrationsDir)).map((m) => ({
    ...m,
    checksum: m.checksum || (m.file && fs.existsSync(m.file) ? fileChecksum(m.file) : contentChecksum(String(m.version) + ':' + String(m.name))),
    checksumRaw: m.checksumRaw || (m.file && fs.existsSync(m.file) ? rawFileChecksum(m.file) : (m.checksum || contentChecksum(String(m.version) + ':' + String(m.name)))),
  })).sort((a, b) => a.version - b.version);

  const existingTablesBefore = tableNames(db);
  const hasMeta = existingTablesBefore.includes('schema_migrations');
  let appliedRows = hasMeta ? db.prepare('SELECT * FROM schema_migrations').all() : [];
  const appliedMap = new Map(appliedRows.map((r) => [Number(r.version), r]));
  const latest = list.length ? list[list.length - 1].version : 0;

  // 已应用迁移的 checksum 不允许漂移（防止悄悄改写历史）
  for (const m of list) {
    const row = appliedMap.get(m.version);
    // 兼容两种行尾下已应用的历史 checksum，但内容真正漂移仍会安全停止
    if (row && row.status === 'applied' && row.checksum !== m.checksum && row.checksum !== m.checksumRaw) {
      throw new MigrationError(`迁移 v${m.version} 已应用但 checksum 不一致，已安全停止（请恢复原迁移文件或新增版本）`, {
        code: 'MIGRATION_CHECKSUM_MISMATCH', version: m.version, name: m.name,
      });
    }
  }

  const pending = list.filter((m) => {
    const row = appliedMap.get(m.version);
    return !(row && row.status === 'applied');
  });

  // 已有业务表且确实存在待执行迁移时，先做原生备份再创建/修改任何内容
  let backupMeta = null;
  const hasUserTables = existingTablesBefore.some((t) => !t.startsWith('sqlite_'));
  if (pending.length && backupBefore && hasUserTables && dbPath && dbPath !== ':memory:') {
    const fromV = hasMeta ? readCurrentVersionSafe(db) : 0;
    const toV = pending[pending.length - 1].version;
    try {
      backupMeta = createBackup({
        db, dbPath, backupDir,
        reason: `pre-migration-v${fromV}-to-v${toV}`,
        triggerOp: 'migrate',
        record: false, // backup_records 可能尚未创建，迁移完成后再补登记
        prune: false,
      });
    } catch (e) {
      throw new MigrationError('迁移前自动备份失败，已停止迁移：' + e.message, { code: 'MIGRATION_BACKUP_FAILED' });
    }
  }

  ensureMetaTables(db);
  if (hasMeta) appliedRows = db.prepare('SELECT * FROM schema_migrations').all();
  const appliedMap2 = new Map(appliedRows.map((r) => [Number(r.version), r]));
  const pending2 = list.filter((m) => {
    const row = appliedMap2.get(m.version);
    return !(row && row.status === 'applied');
  });

  const report = {
    from: readCurrentVersion(db),
    to: null,
    applied: [],
    failed: null,
    backup: backupMeta,
    pending_before: pending2.map((m) => ({ version: m.version, name: m.name })),
  };

  if (!pending2.length) {
    report.to = report.from;
    // 补登记迁移前备份元数据（此时 backup_records 已存在）
    if (backupMeta) { try { recordBackupMetadata(db, { ...backupMeta, schema_version: report.from }); } catch (_) {} }
    return report;
  }

  for (const m of pending2) {
    const startedAt = new Date();
    let runningOk = false;
    try {
      db.prepare(`
        INSERT INTO schema_migrations (version, name, checksum, status, started_at, finished_at, execution_ms, error, backup_path)
        VALUES (?, ?, ?, 'running', ?, NULL, NULL, NULL, ?)
        ON CONFLICT(version) DO UPDATE SET
          name=excluded.name, checksum=excluded.checksum, status='running', started_at=excluded.started_at,
          finished_at=NULL, execution_ms=NULL, error=NULL, backup_path=excluded.backup_path
      `).run(m.version, m.name, m.checksum, startedAt.toISOString(), backupMeta ? backupMeta.path : null);
      runningOk = true;
    } catch (e) {
      throw new MigrationError(`无法记录迁移 v${m.version} 状态：${e.message}`, { code: 'MIGRATION_BOOKKEEPING_FAILED', version: m.version, name: m.name, applied: report.applied, backupPath: backupMeta?.path });
    }

    let began = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      began = true;
      m.up(db, { db, dbPath, logger, backupDir, migration: m });
      const finishedAt = new Date();
      const ms = finishedAt.getTime() - startedAt.getTime();
      db.prepare('UPDATE schema_version SET version=?, updated_at=? WHERE id=1').run(m.version, finishedAt.toISOString());
      db.exec(`PRAGMA user_version = ${Number(m.version)}`);
      db.prepare(`
        UPDATE schema_migrations SET status='applied', finished_at=?, execution_ms=?, error=NULL WHERE version=?
      `).run(finishedAt.toISOString(), ms, m.version);
      db.exec('COMMIT');
      began = false;
      report.applied.push({ version: m.version, name: m.name, execution_ms: ms });
      if (logger) logger(`migrate: applied v${m.version} ${m.name} (${ms}ms)`);
    } catch (e) {
      if (began) { try { db.exec('ROLLBACK'); } catch (_) {} }
      const finishedAt = new Date();
      const ms = finishedAt.getTime() - startedAt.getTime();
      try {
        db.prepare(`
          UPDATE schema_migrations SET status='failed', finished_at=?, execution_ms=?, error=? WHERE version=?
        `).run(finishedAt.toISOString(), ms, String(e.message || e).slice(0, 500), m.version);
      } catch (_) {}
      report.failed = { version: m.version, name: m.name, error: String(e.message || e) };
      report.to = readCurrentVersionSafe(db);
      throw new MigrationError(`迁移 v${m.version} (${m.name}) 执行失败，已回滚并停止：${e.message}`, {
        code: 'MIGRATION_FAILED', version: m.version, name: m.name, applied: report.applied, backupPath: backupMeta?.path,
      });
    }
  }

  report.to = readCurrentVersion(db);
  if (backupMeta) {
    try { recordBackupMetadata(db, backupMeta); } catch (_) {}
  }
  // 若注入的迁移最大版本低于已有版本，不降级 schema_version
  if (report.to > latest) { /* keep current */ }
  return report;
}

function readCurrentVersionSafe(db) {
  try {
    return readCurrentVersion(db);
  } catch (_) {
    try { return Number(db.prepare('PRAGMA user_version').get().user_version) || 0; } catch (_) { return 0; }
  }
}

function getSchemaInfo(db) {
  const version = readCurrentVersionSafe(db);
  let migrations = [];
  try {
    if (tableNames(db).includes('schema_migrations')) {
      migrations = db.prepare('SELECT version, name, status, started_at, finished_at, execution_ms, error, backup_path FROM schema_migrations ORDER BY version ASC').all();
    }
  } catch (_) {}
  return { schema_version: version, migrations };
}

module.exports = {
  MIGRATIONS_DIR, MigrationError, loadMigrations, runMigrations, getSchemaInfo,
  readCurrentVersion, readCurrentVersionSafe, ensureMetaTables,
};
