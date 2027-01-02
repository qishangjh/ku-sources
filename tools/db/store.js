'use strict';
/**
 * 书源抓取工具专用本地小数据库（SQLite，Node 22+ 内置 node:sqlite，零额外依赖）。
 *
 * 目录与数据安全边界：
 * - 仓库内置种子数据库：tools/db/data/library.sqlite（只读基线，不允许运行时写入）。
 * - 用户本地运行数据库：默认 .runtime/library.sqlite（可由 BOOKSOURCE_DB 指定）；首次启动从种子库复制一份。
 * - 自动/手动备份目录：默认 <运行库目录>/backups（.runtime/backups，可由 BOOKSOURCE_BACKUP_DIR 指定）。
 *
 * 事务与并发：
 * - 所有批量/合并/导入/删除/分组写操作使用 SQLite 事务（BEGIN IMMEDIATE / 嵌套 SAVEPOINT），失败完整回滚。
 * - 文件数据库启用 WAL、busy_timeout、外键约束；关键破坏性操作前自动做原生备份（VACUUM INTO）。
 *
 * 表 book_sources 关键字段：
 *   identity_key         bookSourceUrl|bookSourceType（保留 #/## 后缀）
 *   source_json          完整书源 JSON（入库前脱敏断言）
 *   last_checked_at      最近一次校验时间（无论成败）
 *   last_validated_at    最近一次「校验成功」时间点（成功时自动写入当前时间）
 *   last_validated_at_ms 同上毫秒时间戳，用于「三天内未校验成功」筛选
 *   sort_order           界面手工顺序（升序；导出顺序与之一致）
 * book_groups 表：用户分组的持久化清单（含空分组与分组顺序），自动标签不入库
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { assertNoPlaintextSecrets, redactDeep } = require('../mvp/src/prompt');
const { validateS0 } = require('../mvp/src/check');
const {
  resolveBackupDir, createBackup, listBackups, pruneBackups, inspectBackup, resolveBackupPath,
  DEFAULT_KEEP,
} = require('./backup');
const { runMigrations, getSchemaInfo } = require('./migrator');

const SEED_DB = path.join(__dirname, 'data', 'library.sqlite');
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const RUNTIME_DB = path.join(REPO_ROOT, '.runtime', 'library.sqlite');
const DEFAULT_DB = process.env.BOOKSOURCE_DB || RUNTIME_DB;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 校验不通过原因自动计入分组时的标签前缀；校验通过后自动清除，不影响用户自定义分组。 */
const AUTO_FAIL_PREFIX = '未通过:';
/** 手机客户端校验写入分组/注释的失效类标签（如 网站失效 / 搜索目录失效 / 校验超时），合并时从原分组中剔除。 */
const CLIENT_FAIL_TOKEN_RE = /失效|校验超时/;
const AUTO_AUDIT_PREFIX = '审核:';
const SORT_MODES = {
  manual: 'sort_order ASC, id ASC',
  name: 'name COLLATE NOCASE ASC, id ASC',
  success: 'last_validated_at_ms DESC, sort_order ASC, id ASC',
  checked: 'last_checked_at DESC, sort_order ASC, id ASC',
  id: 'id ASC',
  updated: 'updated_at DESC, id DESC',
};

function splitGroups(name) {
  return String(name || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}
function stripAutoFailTags(list) {
  return list.filter((g) => !g.startsWith(AUTO_FAIL_PREFIX));
}
function isAutoTag(g) {
  return g.startsWith(AUTO_FAIL_PREFIX) || g.startsWith(AUTO_AUDIT_PREFIX);
}
function userGroupsOf(row) {
  return stripAutoFailTags(splitGroups(row?.group_name)).filter((g) => !isAutoTag(g));
}
function assertSafeText(text) {
  assertNoPlaintextSecrets(String(text ?? ''));
  return String(text ?? '');
}
function assertValidGroupName(name) {
  const s = String(name ?? '').trim();
  if (!s) throw Object.assign(new Error('分组名不能为空'), { status: 400, code: 'VALIDATION_ERROR' });
  if (s.length > 40) throw Object.assign(new Error('分组名不能超过 40 字'), { status: 400, code: 'VALIDATION_ERROR' });
  if (/[,，]/.test(s)) throw Object.assign(new Error('分组名不能包含逗号'), { status: 400, code: 'VALIDATION_ERROR' });
  if (isAutoTag(s)) throw Object.assign(new Error('自动标签不能作为用户分组'), { status: 400, code: 'VALIDATION_ERROR' });
  return assertSafeText(s);
}
function mergeFailGroup(currentGroup, failGroup, ok) {
  const base = stripAutoFailTags(splitGroups(currentGroup));
  if (ok) return base.join(',');
  if (!failGroup) return currentGroup || '';
  const tag = AUTO_FAIL_PREFIX + String(failGroup).trim().slice(0, 40);
  if (!base.includes(tag)) base.push(tag);
  return base.join(',').slice(0, 160);
}
function identityKey(source) {
  return `${String(source?.bookSourceUrl || '').trim().toLowerCase()}|${source?.bookSourceType}`;
}
function sourceHash(source) {
  return crypto.createHash('sha256').update(JSON.stringify(source)).digest('hex').slice(0, 16);
}
function isEmptyRuleValue(v) {
  return v === undefined || v === null || v === '' || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
}
/** 合并后是否完整保留了成功基线的关键规则（允许补齐空字段，不允许覆盖或删除已有非空规则）。 */
const BASELINE_RULE_KEYS = ['searchUrl', 'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore', 'exploreUrl', 'enabledExplore'];
function rulesCompatible(base, merged) {
  return BASELINE_RULE_KEYS.every((k) => {
    const a = base && base[k];
    const b = merged && merged[k];
    if (isEmptyRuleValue(a)) return true;
    if (typeof a === 'object' && !Array.isArray(a)) {
      return Object.entries(a).every(([sub, av]) => isEmptyRuleValue(av) || (b && JSON.stringify(b[sub]) === JSON.stringify(av)));
    }
    return JSON.stringify(a) === JSON.stringify(b);
  });
}
function isRowSuccessItem(row) {
  return Boolean(row && row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid');
}
function isSuccess(result) {
  return Boolean(result && result.verdict === 'valid' && result.disposition === 'ENABLE');
}
/** S0 是离线确定性契约校验：失败时不得被成功基线保护（preserveSuccess）豁免。 */
function isS0Failure(result) {
  if (!result || typeof result !== 'object') return false;
  if (result.error_kind === 'CONTRACT_INVALID') return true;
  if (Array.isArray(result.s0_errors) && result.s0_errors.length > 0) return true;
  return false;
}
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) {}
}
function isBusyError(e) {
  const msg = String(e && e.message || e || '');
  return /database is locked|SQLITE_BUSY|database table is locked/i.test(msg);
}
function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (c) => '\\' + c);
}

class LibraryStore {
  constructor(dbPath = DEFAULT_DB, opts = {}) {
    this.opts = { autoBackup: true, backupKeep: DEFAULT_KEEP, ...opts };
    this.dbPath = dbPath;
    this.bootstrapped_from_seed = false;
    this._dataVersion = 0;
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(dbPath);
      if (resolved === path.resolve(SEED_DB) && opts.allowSeed !== true) {
        throw Object.assign(new Error('仓库内置种子数据库为只读快照（tools/db/data/library.sqlite），运行时请使用 .runtime/library.sqlite 或 BOOKSOURCE_DB 指定用户库'), { code: 'SEED_DB_READONLY' });
      }
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      if (!fs.existsSync(resolved) && resolved === path.resolve(DEFAULT_DB) && fs.existsSync(SEED_DB)) {
        fs.copyFileSync(SEED_DB, resolved);
        this.bootstrapped_from_seed = true;
      }
      this.dbPath = resolved;
      this.backupDir = resolveBackupDir(this.dbPath, { backupDir: opts.backupDir });
    } else {
      this.backupDir = null;
    }
    this._txDepth = 0;
    this._savepointSeq = 0;
    // 变更日志：记录每个写事务触碰的书源 id，供上层列表缓存做增量补丁；
    // full=true 表示结构/顺序变化（重排、恢复等）必须整体失效。
    this._changeLog = [];
    this._pendingChange = null;
    this._closed = true;
    this.db = null;
    this.migrationReport = null;
    this._open();
    this._configure();
    try {
      this.migrationReport = runMigrations(this.db, {
        dbPath: this.dbPath,
        backupDir: this.backupDir,
        backupBefore: this.opts.backupBeforeMigration !== false,
        logger: this.opts.logger || null,
      });
    } catch (e) {
      try { this.db.close(); } catch (_) {}
      this._closed = true;
      throw e;
    }
  }

  _open() {
    this.db = new DatabaseSync(this.dbPath);
    this._stmtCache = new Map();
    this._closed = false;
  }

  /** 预编译语句缓存：批量校验/导入/打标签等循环复用同一条 SQL，避免反复编译。 */
  _prepare(sql) {
    let stmt = this._stmtCache.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      if (this._stmtCache.size >= 200) this._stmtCache.clear();
      this._stmtCache.set(sql, stmt);
    }
    return stmt;
  }

  _configure() {
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY;');
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 1000;');
      // 只读查询走 mmap 映射，省去每页 read() 拷贝；库文件通常几十 MB，上限 256MB
      this.db.exec('PRAGMA mmap_size = 268435456;');
    }
  }

  close() {
    if (this._closed || !this.db) return;
    try {
      if (this.dbPath !== ':memory:') {
        try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (_) {}
      }
    } catch (_) {}
    this._stmtCache = null;
    try { this.db.close(); } catch (_) {}
    this._closed = true;
  }

  /** 恢复后重新打开连接并执行迁移。 */
  reopen() {
    if (!this._closed) this.close();
    this._dataVersion = (this._dataVersion || 0) + 1;
    this._changeLog = [];
    this._pendingChange = null;
    this._open();
    this._configure();
    this.migrationReport = runMigrations(this.db, {
      dbPath: this.dbPath,
      backupDir: this.backupDir,
      backupBefore: this.opts.backupBeforeMigration !== false,
      logger: this.opts.logger || null,
    });
    return this;
  }

  /** 数据版本号：写事务提交即递增，供上层列表/统计记忆化缓存失效。 */
  dataVersion() {
    return this._dataVersion || 0;
  }

  _ensureOpen() {
    if (this._closed || !this.db) throw Object.assign(new Error('数据库连接已关闭'), { code: 'DB_CLOSED' });
  }

  /** 同步事务包装：支持嵌套 SAVEPOINT、回滚与 SQLITE_BUSY 重试。回调必须同步。 */
  withTransaction(fn, { immediate = true } = {}) {
    this._ensureOpen();
    if (typeof fn !== 'function') throw new TypeError('withTransaction 需要回调函数');
    if (this._txDepth > 0) {
      const sp = `sp_${++this._savepointSeq}`;
      this.db.exec('SAVEPOINT ' + sp);
      try {
        const r = fn();
        if (r && typeof r.then === 'function') throw new Error('事务回调必须是同步函数');
        this.db.exec('RELEASE ' + sp);
        return r;
      } catch (e) {
        try { this.db.exec('ROLLBACK TO ' + sp); this.db.exec('RELEASE ' + sp); } catch (_) {}
        throw e;
      }
    }
    const outerChange = this._pendingChange;
    for (let attempt = 0; ; attempt++) {
      let began = false;
      this._pendingChange = { ids: new Set(), full: false };
      try {
        this.db.exec(immediate ? 'BEGIN IMMEDIATE' : 'BEGIN');
        began = true;
        this._txDepth = 1;
        const r = fn();
        if (r && typeof r.then === 'function') throw new Error('事务回调必须是同步函数');
        this.db.exec('COMMIT');
        this._txDepth = 0;
        const pending = this._pendingChange;
        this._pendingChange = outerChange;
        this._dataVersion += 1;
        if (pending && (pending.full || pending.ids.size)) {
          this._changeLog.push({ version: this._dataVersion, full: pending.full, ids: pending.full ? [] : [...pending.ids] });
          if (this._changeLog.length > 200) this._changeLog.splice(0, this._changeLog.length - 200);
        }
        return r;
      } catch (e) {
        this._pendingChange = outerChange;
        if (began) {
          try { this.db.exec('ROLLBACK'); } catch (_) {}
        }
        this._txDepth = 0;
        if (isBusyError(e) && attempt < 8) {
          sleepSync(25 * (attempt + 1));
          continue;
        }
        throw e;
      }
    }
  }

  /** 记录本事务内变更的书源 id；full=true 表示缓存必须整体失效。 */
  _noteChange(id, { full = false } = {}) {
    const pending = this._pendingChange;
    if (!pending) return;
    if (full) { pending.full = true; return; }
    const n = Number(id);
    if (Number.isInteger(n)) pending.ids.add(n);
  }

  _noteFullChange() {
    if (this._pendingChange) this._pendingChange.full = true;
  }

  /**
   * 查询自 version 以来提交的变更（供上层做增量缓存补丁）。
   * 返回 { ids, full }；若历史已被裁剪、存在未记录变更（如分组目录调整）或发生整体变化，返回 null 表示需整体失效。
   */
  changesSince(version) {
    const v = Number(version);
    if (!Number.isFinite(v)) return null;
    if (v === this._dataVersion) return { ids: [], full: false };
    if (v > this._dataVersion) return null;
    const log = this._changeLog || [];
    if (!log.length) return null;
    const ids = new Set();
    let expect = v + 1;
    for (const e of log) {
      if (e.version < expect) continue;
      if (e.version !== expect) return null;
      if (e.full) return null;
      for (const id of e.ids) ids.add(id);
      expect += 1;
    }
    if (expect !== this._dataVersion + 1) return null;
    return { ids: [...ids], full: false };
  }

  /** 需要时手动 checkpoint（WAL）。 */
  checkpoint(mode = 'PASSIVE') {
    this._ensureOpen();
    if (this.dbPath === ':memory:') return null;
    const m = ['PASSIVE', 'FULL', 'RESTART', 'TRUNCATE'].includes(mode) ? mode : 'PASSIVE';
    return this._prepare(`PRAGMA wal_checkpoint(${m})`).get();
  }

  schemaInfo() {
    this._ensureOpen();
    return getSchemaInfo(this.db);
  }

  _autoBackup(triggerOp, { skipBackup = false, reason = '' } = {}) {
    if (skipBackup || this.opts.autoBackup === false || this.dbPath === ':memory:') return null;
    if (this._txDepth > 0) return null; // 已在批量事务中由外层统一备份
    try {
      return createBackup({
        db: this.db, dbPath: this.dbPath, backupDir: this.backupDir,
        reason: reason || `auto-pre-${triggerOp}`, triggerOp,
        keep: this.opts.backupKeep,
      });
    } catch (e) {
      throw Object.assign(new Error('重要写操作前自动备份失败，已取消操作：' + e.message), { code: 'BACKUP_FAILED', cause: e });
    }
  }

  // ---- 备份与恢复 ----
  createBackup(opts = {}) {
    this._ensureOpen();
    if (this._txDepth > 0) throw Object.assign(new Error('不能在事务中创建备份'), { code: 'BACKUP_IN_TRANSACTION' });
    return createBackup({
      db: this.db, dbPath: this.dbPath, backupDir: opts.backupDir || this.backupDir,
      reason: opts.reason || 'manual', triggerOp: opts.triggerOp || '',
      keep: opts.keep ?? this.opts.backupKeep, maxAgeDays: opts.maxAgeDays ?? 0,
      record: opts.record !== false, prune: opts.prune !== false,
    });
  }

  listBackups(opts = {}) {
    this._ensureOpen();
    return listBackups({ db: this.db, dbPath: this.dbPath, backupDir: opts.backupDir || this.backupDir, includeMissing: opts.includeMissing === true });
  }

  /** 周期性备份：距最近一次备份超过 intervalHours 才创建；否则跳过并返回下次到期时间。 */
  createPeriodicBackup({ intervalHours = 24, reason = 'periodic', triggerOp = 'periodic', keep = null, maxAgeDays = 0, now = Date.now() } = {}) {
    this._ensureOpen();
    if (this._txDepth > 0) throw Object.assign(new Error('不能在事务中创建备份'), { code: 'BACKUP_IN_TRANSACTION' });
    const intervalMs = Math.max(1, Number(intervalHours) || 24) * 3600 * 1000;
    const latest = this.listBackups()[0] || null;
    const latestMs = latest ? Date.parse(latest.created_at) || 0 : 0;
    const dueAt = latestMs ? latestMs + intervalMs : 0;
    if (latest && now < dueAt) {
      return { created: false, reason: 'not_due', latest, due_at: new Date(dueAt).toISOString(), interval_ms: intervalMs };
    }
    const backup = createBackup({
      db: this.db, dbPath: this.dbPath, backupDir: this.backupDir,
      reason, triggerOp, keep: keep ?? this.opts.backupKeep, maxAgeDays,
    });
    return { created: true, reason: 'created', backup, due_at: new Date(now + intervalMs).toISOString(), interval_ms: intervalMs };
  }

  pruneBackups(opts = {}) {
    this._ensureOpen();
    return pruneBackups({
      db: this.db, dbPath: this.dbPath, backupDir: opts.backupDir || this.backupDir,
      keep: opts.keep ?? this.opts.backupKeep, maxAgeDays: opts.maxAgeDays ?? 0,
      record: true, protectedFiles: opts.protectedFiles || [],
    });
  }

  verifyBackup(filenameOrFile) {
    const file = resolveBackupPath({ file: filenameOrFile, dbPath: this.dbPath, backupDir: this.backupDir });
    return inspectBackup(file);
  }

  /**
   * 一键恢复：必须 confirm===true；恢复前自动创建安全备份；备份损坏或切换失败时原数据库保持不变。
   */
  restoreFromBackup(filenameOrFile, { confirm = false, backupDir = this.backupDir } = {}) {
    this._ensureOpen();
    if (confirm !== true) {
      throw Object.assign(new Error('恢复数据库需要二次确认（请显式传入 confirm: true）'), { status: 400, code: 'RESTORE_CONFIRM_REQUIRED' });
    }
    if (this.dbPath === ':memory:') throw Object.assign(new Error('内存数据库不支持恢复'), { code: 'RESTORE_UNSUPPORTED' });
    const backupPath = resolveBackupPath({ file: filenameOrFile, dbPath: this.dbPath, backupDir });
    if (!fs.existsSync(backupPath)) throw Object.assign(new Error('备份文件不存在：' + path.basename(backupPath)), { code: 'BACKUP_NOT_FOUND', status: 404 });
    const checked = inspectBackup(backupPath);
    if (!checked.ok) throw Object.assign(new Error('备份完整性检查失败，拒绝恢复：' + checked.integrity), { code: 'BACKUP_CORRUPTED', status: 400 });
    if (!checked.tables.includes('book_sources')) throw Object.assign(new Error('备份不是有效的书源源库数据库'), { code: 'BACKUP_INVALID', status: 400 });

    // 恢复前保护：先给当前库做原生安全备份
    let safety;
    try {
      safety = createBackup({
        db: this.db, dbPath: this.dbPath, backupDir: this.backupDir,
        reason: 'pre-restore', triggerOp: 'restore', keep: this.opts.backupKeep, prune: false,
      });
    } catch (e) {
      throw Object.assign(new Error('恢复前安全备份失败，已取消恢复：' + e.message), { code: 'RESTORE_SAFETY_BACKUP_FAILED', cause: e });
    }

    const dbFile = this.dbPath;
    const tmpFile = `${dbFile}.restore-tmp-${process.pid}-${Date.now()}`;
    const oldFile = `${dbFile}.restore-old-${process.pid}-${Date.now()}`;
    const removeSidecars = () => {
      for (const suffix of ['-wal', '-shm']) {
        try { if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix); } catch (_) {}
      }
    };
    const fsyncFile = (f) => {
      let fd;
      try { fd = fs.openSync(f, 'r'); fs.fsyncSync(fd); } catch (_) {} finally { try { fd !== undefined && fs.closeSync(fd); } catch (_) {} }
    };

    try {
      fs.copyFileSync(backupPath, tmpFile);
      fsyncFile(tmpFile);
      const tmpCheck = inspectBackup(tmpFile);
      if (!tmpCheck.ok || !tmpCheck.tables.includes('book_sources')) throw new Error('待恢复文件校验失败：' + tmpCheck.integrity);
    } catch (e) {
      try { fs.existsSync(tmpFile) && fs.unlinkSync(tmpFile); } catch (_) {}
      throw Object.assign(new Error('恢复失败，原数据库保持不变：' + e.message), { code: 'RESTORE_FAILED', cause: e });
    }

    // 关闭当前连接（先 checkpoint，避免 WAL 残留）
    this.close();
    let swapped = false;
    let oldRenamed = false;
    try {
      removeSidecars();
      if (fs.existsSync(dbFile)) { fs.renameSync(dbFile, oldFile); oldRenamed = true; }
      fs.renameSync(tmpFile, dbFile);
      swapped = true;
      this._open();
      this._configure();
      const integrity = this._prepare('PRAGMA integrity_check').get();
      const integrityText = integrity ? Object.values(integrity)[0] : '';
      if (String(integrityText).toLowerCase() !== 'ok') throw new Error('恢复后完整性检查失败：' + integrityText);
      this.migrationReport = runMigrations(this.db, {
        dbPath: this.dbPath, backupDir: this.backupDir, backupBefore: true, logger: this.opts.logger || null,
      });
      const count = this._prepare('SELECT COUNT(*) AS c FROM book_sources').get().c;
      // 先完成全部恢复后校验与结果读取，成功后才删除旧库文件；任何一步失败都可回滚原库
      const schemaVersion = this.schemaInfo().schema_version;
      const statsSnapshot = this.stats();
      if (oldRenamed) { try { fs.unlinkSync(oldFile); } catch (_) {} }
      return {
        restored_from: path.basename(backupPath),
        safety_backup: safety.filename,
        schema_version: schemaVersion,
        book_sources: count,
        stats: statsSnapshot,
      };
    } catch (e) {
      // 切回原数据库
      try { this.db && this.db.close(); } catch (_) {}
      this._closed = true;
      try { if (swapped && fs.existsSync(dbFile)) fs.unlinkSync(dbFile); } catch (_) {}
      try { if (oldRenamed && fs.existsSync(oldFile)) fs.renameSync(oldFile, dbFile); } catch (_) {}
      removeSidecars();
      try { this._open(); this._configure(); } catch (_) {}
      try { fs.existsSync(tmpFile) && fs.unlinkSync(tmpFile); } catch (_) {}
      throw Object.assign(new Error('恢复失败，已回滚并保留原数据库：' + e.message), { code: 'RESTORE_FAILED', cause: e });
    }
  }

  /** 兼容旧入口：旧库补齐 sort_order 与分组清单（现由迁移 001 统一负责）。 */
  migrate() {
    this.migrationReport = runMigrations(this.db, {
      dbPath: this.dbPath, backupDir: this.backupDir, backupBefore: true, logger: this.opts.logger || null,
    });
    return this.migrationReport;
  }

  /** 把书源中出现的用户分组补登到 book_groups（自动标签「未通过:」「审核:」不入库）。 */
  syncGroupCatalog() {
    const all = this._prepare('SELECT group_name FROM book_sources').all();
    const known = new Set(this._prepare('SELECT name FROM book_groups').all().map((r) => r.name));
    const now = new Date().toISOString();
    const ins = this._prepare('INSERT OR IGNORE INTO book_groups (name, sort_order, created_at) VALUES (?, ?, ?)');
    let order = this._prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM book_groups').get().m;
    for (const row of all) {
      for (const g of userGroupsOf(row)) {
        if (known.has(g)) continue;
        known.add(g);
        ins.run(g, ++order, now);
      }
    }
  }

  /** 只登记单个书源分组列里出现的用户分组，避免批量导入/更新时每次全表扫描。 */
  syncGroupsForName(groupName) {
    const groups = userGroupsOf({ group_name: groupName });
    if (!groups.length) return;
    const exists = this._prepare('SELECT 1 AS x FROM book_groups WHERE name=?');
    const maxStmt = this._prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM book_groups');
    const ins = this._prepare('INSERT OR IGNORE INTO book_groups (name, sort_order, created_at) VALUES (?, ?, ?)');
    const now = new Date().toISOString();
    let order = null;
    for (const g of groups) {
      if (exists.get(g)) continue;
      if (order === null) order = maxStmt.get().m ?? -1;
      ins.run(g, ++order, now);
    }
  }

  nextSortOrder() {
    return (this._prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM book_sources').get().m ?? -1) + 1;
  }

  /** 同时更新 group_name 列与书源 JSON 的 bookSourceGroup（自动标签只留列里），不改成功时间与排序。 */
  setRowGroups(id, userGroupList, opts = {}) {
    let row = opts.preloadedRow || null;
    if (!row) {
      row = this._prepare('SELECT id, group_name, source_json FROM book_sources WHERE id=?').get(Number(id));
    }
    if (!row) throw Object.assign(new Error('记录不存在：' + id), { status: 404, code: 'NOT_FOUND' });
    const auto = splitGroups(row.group_name).filter(isAutoTag);
    const users = [...new Set(userGroupList.map(assertValidGroupName))].slice(0, 12);
    const group = [...users, ...auto].join(',').slice(0, 160);
    const source = { ...JSON.parse(row.source_json), bookSourceGroup: users.join(',') };
    const json = JSON.stringify(source);
    this._prepare('UPDATE book_sources SET group_name=?, source_json=?, source_hash=? WHERE id=?')
      .run(group, json, sourceHash(source), Number(id));
    this._noteChange(id);
    return opts.returnItem === false ? null : this.get(Number(id));
  }

  upsert({ source, origin = 'web', notes = '', template = '' }) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw Object.assign(new Error('source 必须是单条书源对象'), { status: 400, code: 'VALIDATION_ERROR' });
    const key = identityKey(source);
    if (!source.bookSourceUrl) throw Object.assign(new Error('source.bookSourceUrl 缺失，无法计算 identity_key'), { status: 400, code: 'VALIDATION_ERROR' });
    const json = JSON.stringify(source);
    const hash = sourceHash(source);
    const now = new Date().toISOString();
    const safeNotes = assertSafeText(Array.isArray(notes) ? notes.join('；') : notes);
    const safeTpl = assertSafeText(template);
    const groupName = String(source.bookSourceGroup || '');
    return this.withTransaction(() => {
      const existing = this._prepare('SELECT id, source_hash FROM book_sources WHERE identity_key=?').get(key);
      if (existing) {
        const changed = existing.source_hash !== hash;
        this._prepare(`
          UPDATE book_sources SET name=?, url=?, type=?, group_name=?, source_json=?, source_hash=?,
            origin=?, notes=?, template=?, updated_at=?,
            last_validated_at=CASE WHEN ? THEN NULL ELSE last_validated_at END,
            last_validated_at_ms=CASE WHEN ? THEN NULL ELSE last_validated_at_ms END,
            verdict=CASE WHEN ? THEN 'stale' ELSE verdict END,
            disposition=CASE WHEN ? THEN 'REVIEW' ELSE disposition END
          WHERE identity_key=?
        `).run(
          String(source.bookSourceName || ''), String(source.bookSourceUrl || ''), Number(source.bookSourceType ?? 0),
          groupName, json, hash, String(origin), safeNotes, safeTpl, now,
          changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, key
        );
        this.syncGroupsForName(groupName);
        this._noteChange(existing.id);
        return { ...this.getByKey(key), updated: true, rules_changed: changed };
      }
      this._prepare(`
        INSERT INTO book_sources (identity_key, name, url, type, group_name, source_json, source_hash,
          origin, notes, template, created_at, updated_at, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(key, String(source.bookSourceName || ''), String(source.bookSourceUrl || ''),
        Number(source.bookSourceType ?? 0), groupName, json, hash,
        String(origin), safeNotes, safeTpl, now, now, this.nextSortOrder());
      this.syncGroupsForName(groupName);
      const inserted = this.getByKey(key);
      if (inserted) this._noteChange(inserted.id);
      return { ...inserted, updated: false, rules_changed: false };
    });
  }

  rowToItem(row) {
    if (!row) return null;
    const { source_json, report_json, log_md, prompt_md, ...rest } = row;
    return {
      ...rest,
      source: JSON.parse(source_json),
      result: report_json ? JSON.parse(report_json) : null,
      log_md: log_md || '',
      prompt_md: prompt_md || '',
      all_four_pass: row.all_four_pass === null ? null : Boolean(row.all_four_pass),
    };
  }

  get(id) {
    this._ensureOpen();
    return this.rowToItem(this._prepare('SELECT * FROM book_sources WHERE id=?').get(Number(id)));
  }

  getByKey(key) {
    this._ensureOpen();
    return this.rowToItem(this._prepare('SELECT * FROM book_sources WHERE identity_key=?').get(String(key)));
  }

  _listWhere({ search = '', scope = 'all', days = 3 } = {}) {
    const clauses = [];
    const params = [];
    if (search) {
      const q = '%' + escapeLike(String(search).toLowerCase()) + '%';
      clauses.push("(lower(name) LIKE ? ESCAPE '\\' OR lower(url) LIKE ? ESCAPE '\\' OR lower(identity_key) LIKE ? ESCAPE '\\' OR lower(group_name) LIKE ? ESCAPE '\\' OR CAST(id AS TEXT) LIKE ? ESCAPE '\\')");
      params.push(q, q, q, q, '%' + escapeLike(String(search).toLowerCase()) + '%');
    }
    if (scope === 'successful') {
      clauses.push("last_validated_at_ms IS NOT NULL AND disposition='ENABLE' AND verdict='valid'");
    }
    if (scope === 'due') {
      clauses.push('(last_validated_at_ms IS NULL OR last_validated_at_ms < ?)');
      params.push(Date.now() - Number(days) * DAY_MS);
    }
    return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
  }

  list({ search = '', scope = 'all', days = 3, sort = 'manual', limit = null, offset = 0 } = {}) {
    this._ensureOpen();
    const orderBy = SORT_MODES[sort] || SORT_MODES.manual;
    const { where, params } = this._listWhere({ search, scope, days });
    let sql = 'SELECT * FROM book_sources ' + where + ' ORDER BY ' + orderBy;
    const lim = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(5000, Number(limit)) : null;
    const off = Number.isInteger(Number(offset)) && Number(offset) > 0 ? Number(offset) : 0;
    const qp = [...params];
    if (lim !== null) { sql += ' LIMIT ? OFFSET ?'; qp.push(lim, off); }
    return this._prepare(sql).all(...qp).map((r) => this.rowToItem(r));
  }

  countList({ search = '', scope = 'all', days = 3 } = {}) {
    this._ensureOpen();
    const { where, params } = this._listWhere({ search, scope, days });
    return this._prepare('SELECT COUNT(*) AS c FROM book_sources ' + where).get(...params).c;
  }

  listPage({ search = '', scope = 'all', days = 3, sort = 'manual', page = 1, pageSize = 50 } = {}) {
    const size = Math.max(1, Math.min(500, Number(pageSize) || 50));
    const p = Math.max(1, Number(page) || 1);
    const total = this.countList({ search, scope, days });
    const items = this.list({ search, scope, days, sort, limit: size, offset: (p - 1) * size });
    return { items, total, page: p, page_size: size, pages: Math.max(1, Math.ceil(total / size)) };
  }

  /** 轻量全量投影：排除 source_json / log_md / prompt_md，供服务端筛选与分面计算，避免无谓的解析与传输。 */
  listForFilter({ sort = 'manual', summary = false, withSource = false } = {}) {
    this._ensureOpen();
    const orderBy = SORT_MODES[sort] || SORT_MODES.manual;
    const safeJson = (text) => {
      if (text === null || text === undefined || text === '') return null;
      if (typeof text !== 'string') return text;
      try { return JSON.parse(text); } catch (_) { return null; }
    };
    const truthy = (v) => v === 1 || v === true || v === '1';
    if (!summary) {
      const sql = `SELECT id, name, url, type, group_name, identity_key, origin, notes, template,
        created_at, updated_at, last_checked_at, last_validated_at, last_validated_at_ms,
        verdict, disposition, all_four_pass, report_json${withSource ? ', source_json' : ''}
        FROM book_sources ORDER BY ${orderBy}`;
      return this._prepare(sql).all().map((r) => {
        const { report_json, source_json, ...rest } = r;
        return {
          ...rest,
          result: report_json ? JSON.parse(report_json) : null,
          ...(withSource ? { source: JSON.parse(source_json) } : {}),
          all_four_pass: r.all_four_pass === null ? null : Boolean(r.all_four_pass),
        };
      });
    }
    // 摘要模式：列表/筛选/统计只需 report 的关键字段。用多路径 json_extract 一次解析 JSON，
    // 避免每行 11 次独立解析 + 全量 JSON.parse 大 report_json（steps/log/evidence 等）。
    const sql = `SELECT id, name, url, type, group_name, identity_key, origin, notes, template,
      created_at, updated_at, last_checked_at, last_validated_at, last_validated_at_ms,
      verdict, disposition, all_four_pass,
      CASE WHEN report_json IS NULL OR report_json = '' THEN 0 ELSE 1 END AS has_report,
      json_extract(report_json, '$.verdict', '$.disposition', '$.error_kind', '$.checked_at',
        '$.baseline_protected', '$.baseline_note', '$.source', '$.all_four_pass',
        '$.failed_stages', '$.kuyue_groups', '$.stage_matrix') AS r_report${withSource ? ', source_json' : ''}
      FROM book_sources ORDER BY ${orderBy}`;
    return this._prepare(sql).all().map((r) => {
      let report = null;
      if (r.has_report) {
        const arr = safeJson(r.r_report);
        if (Array.isArray(arr)) {
          report = {
            verdict: arr[0] ?? null,
            disposition: arr[1] ?? null,
            error_kind: arr[2] ?? null,
            checked_at: arr[3] ?? null,
            baseline_protected: arr[4] === null || arr[4] === undefined ? undefined : truthy(arr[4]),
            baseline_note: arr[5] ?? null,
            source: arr[6] ?? null,
            all_four_pass: truthy(arr[7]),
            failed_stages: safeJson(arr[8]),
            kuyue_groups: safeJson(arr[9]),
            stage_matrix: safeJson(arr[10]) || {},
          };
        }
      }
      // 显式构造对象（避免逐行 rest/spread 临时对象），字段与顺序与原实现保持一致
      const item = {
        id: r.id, name: r.name, url: r.url, type: r.type, group_name: r.group_name,
        identity_key: r.identity_key, origin: r.origin, notes: r.notes, template: r.template,
        created_at: r.created_at, updated_at: r.updated_at,
        last_checked_at: r.last_checked_at, last_validated_at: r.last_validated_at,
        last_validated_at_ms: r.last_validated_at_ms, verdict: r.verdict, disposition: r.disposition,
        all_four_pass: r.all_four_pass === null ? null : Boolean(r.all_four_pass),
        result: report,
      };
      if (withSource) item.source = JSON.parse(r.source_json);
      return item;
    });
  }

  /** 轻量投影：不读 source_json/report_json/log_md/prompt_md，供只需身份字段的匹配/规划使用。 */
  listLite({ withSource = false } = {}) {
    this._ensureOpen();
    const sql = `SELECT id, name, url, type, group_name, identity_key, origin, notes, template,
      created_at, updated_at, last_checked_at, last_validated_at, last_validated_at_ms,
      verdict, disposition, all_four_pass${withSource ? ', source_json' : ''}
      FROM book_sources ORDER BY ${SORT_MODES.manual}`;
    return this._prepare(sql).all().map((r) => {
      const { source_json, ...rest } = r;
      return {
        ...rest,
        ...(withSource ? { source: JSON.parse(source_json) } : {}),
        all_four_pass: r.all_four_pass === null ? null : Boolean(r.all_four_pass),
      };
    });
  }

  isDue(item, days = 3) {
    const cutoff = Date.now() - Number(days) * DAY_MS;
    return item.last_validated_at_ms === null || item.last_validated_at_ms < cutoff;
  }

  selectDue(days = 3) { return this.list({ scope: 'due', days }); }
  selectSuccessful() { return this.list({ scope: 'successful' }); }

  selectByIds(ids) {
    this._ensureOpen();
    const set = [...new Set((ids || []).map(Number).filter(Number.isInteger))];
    if (!set.length) return [];
    const placeholders = set.map(() => '?').join(',');
    return this._prepare(`SELECT * FROM book_sources WHERE id IN (${placeholders}) ORDER BY sort_order ASC, id ASC`).all(...set).map((r) => this.rowToItem(r));
  }

  recordValidation(id, result, { logMd = '', promptMd = '', failGroup = '', preserveSuccess = true } = {}) {
    this._ensureOpen();
    const now = new Date().toISOString();
    const ok = isSuccess(result);
    assertSafeText(JSON.stringify(result));
    return this.withTransaction(() => {
      const row = this._prepare('SELECT last_validated_at, last_validated_at_ms, disposition, verdict, group_name FROM book_sources WHERE id=?').get(Number(id));
      if (!row) return null;
      const wasSuccess = row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid';
      const protectedBaseline = Boolean(preserveSuccess && wasSuccess && !ok && !isS0Failure(result));
      const effectiveOk = ok || protectedBaseline;
      const report = protectedBaseline ? { ...result, baseline_protected: true, baseline_note: '已有成功基线受保护，本次失败仅作诊断' } : result;
      const group = protectedBaseline ? stripAutoFailTags(splitGroups(row.group_name)).join(',')
        : mergeFailGroup(row.group_name, failGroup, ok);
      this._prepare(`
        UPDATE book_sources SET last_checked_at=?,
          last_validated_at=?, last_validated_at_ms=?,
          verdict=?, disposition=?, all_four_pass=?, report_json=?, log_md=?, prompt_md=?, updated_at=?,
          group_name=?
        WHERE id=?
      `).run(now, effectiveOk ? (protectedBaseline ? row.last_validated_at : now) : null,
        effectiveOk ? (protectedBaseline ? row.last_validated_at_ms : Date.now()) : null,
        effectiveOk ? 'valid' : String(result.verdict || 'unknown'),
        effectiveOk ? 'ENABLE' : String(result.disposition || 'REVIEW'),
        effectiveOk ? 1 : 0, JSON.stringify(report), String(logMd || ''), String(promptMd || ''), now,
        group, Number(id));
      this._noteChange(id);
      return this.get(Number(id));
    });
  }

  /** 编辑书源后保存回源库：规则变更会清除成功时间并标记 stale；保留已有自动失败分组标签。 */
  updateSource(id, source) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw Object.assign(new Error('source 必须是单条书源对象'), { status: 400, code: 'VALIDATION_ERROR' });
    return this.withTransaction(() => {
      const row = this._prepare('SELECT id, identity_key, source_hash, group_name FROM book_sources WHERE id=?').get(Number(id));
      if (!row) throw Object.assign(new Error('记录不存在：' + id), { status: 404, code: 'NOT_FOUND' });
      if (!source.bookSourceUrl) throw Object.assign(new Error('source.bookSourceUrl 缺失，无法计算 identity_key'), { status: 400, code: 'VALIDATION_ERROR' });
      const key = identityKey(source);
      if (key !== row.identity_key) {
        const conflict = this._prepare('SELECT id FROM book_sources WHERE identity_key=?').get(key);
        if (conflict && conflict.id !== row.id) {
          throw Object.assign(new Error(`已存在相同站点地址与类型的书源 #${conflict.id}，无法保存为重复身份`), { status: 409 });
        }
      }
      const json = JSON.stringify(source);
      const hash = sourceHash(source);
      const changed = hash !== row.source_hash;
      const now = new Date().toISOString();
      const autoTags = splitGroups(row.group_name).filter((g) => g.startsWith(AUTO_FAIL_PREFIX));
      const group = [String(source.bookSourceGroup || '').trim(), ...autoTags].filter(Boolean).join(',').slice(0, 160);
      this._prepare(`
        UPDATE book_sources SET identity_key=?, name=?, url=?, type=?, group_name=?, source_json=?, source_hash=?, updated_at=?,
          last_validated_at=CASE WHEN ? THEN NULL ELSE last_validated_at END,
          last_validated_at_ms=CASE WHEN ? THEN NULL ELSE last_validated_at_ms END,
          verdict=CASE WHEN ? THEN 'stale' ELSE verdict END,
          disposition=CASE WHEN ? THEN 'REVIEW' ELSE disposition END
        WHERE id=?
      `).run(key, String(source.bookSourceName || ''), String(source.bookSourceUrl || ''), Number(source.bookSourceType ?? 0),
        group, json, hash, now,
        changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, changed ? 1 : 0, Number(id));
      this._noteChange(id);
      this.syncGroupsForName(group);
      return { ...this.get(Number(id)), rules_changed: changed };
    });
  }

  _deleteRows(ids) {
    const list = [...new Set((ids || []).map(Number).filter(Number.isInteger))];
    if (!list.length) return 0;
    let count = 0;
    for (let off = 0; off < list.length; off += 500) {
      const chunk = list.slice(off, off + 500);
      const ph = chunk.map(() => '?').join(',');
      count += this._prepare(`DELETE FROM book_sources WHERE id IN (${ph})`).run(...chunk).changes;
    }
    for (const id of list) this._noteChange(id);
    return count;
  }

  /**
   * 用「合并结果」替换一组重复书源（合并工作流收口）：
   * - 整个替换（读取旧行 → 删除 → 更新/插入 → 成功基线保护 → 一致性校验）在同一个 SQLite 事务中完成；
   *   任一步失败完整回滚，不会出现「旧源已删、新源未写入」的部分提交。
   * - 并发合并同一组数据时由 BEGIN IMMEDIATE 串行化；若旧行已被另一请求合并，按 identity_key 幂等更新已有记录，
   *   不产生重复行。
   */
  replaceGroupWithMerged({ ids = [], source, origin = 'merge', preserveSuccess = true, skipBackup = false } = {}) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw Object.assign(new Error('source 必须是单条书源对象'), { status: 400, code: 'VALIDATION_ERROR' });
    if (!source.bookSourceUrl) throw Object.assign(new Error('source.bookSourceUrl 缺失，无法计算 identity_key'), { status: 400, code: 'VALIDATION_ERROR' });
    this._autoBackup('replace-group-with-merged', { skipBackup });
    const idList = [...new Set((ids || []).map(Number).filter(Number.isInteger))];
    const key = identityKey(source);
    return this.withTransaction(() => {
      const oldRows = idList.map((id) => this.get(id)).filter(Boolean);
      const beforeCount = this._prepare('SELECT COUNT(*) AS c FROM book_sources').get().c;
      let keep = oldRows.find((r) => r.identity_key === key) || null;
      // 幂等重放：旧行已被上一请求合并掉，但同身份记录已存在 → 复用该行，不重复插入
      if (!keep && oldRows.length === 0) keep = this.getByKey(key);
      const baseline = (keep && isRowSuccessItem(keep)) ? keep : oldRows.find(isRowSuccessItem) || null;
      const deletedIds = oldRows.filter((r) => !keep || r.id !== keep.id).map((r) => r.id);
      const deleted = deletedIds.length ? this._deleteRows(deletedIds) : 0;
      if (deleted !== deletedIds.length) throw Object.assign(new Error('合并替换一致性校验失败：待删除行数不一致'), { code: 'MERGE_CONSISTENCY_FAILED' });

      let saved;
      if (keep) {
        saved = this.updateSource(keep.id, source);
      } else {
        saved = this.upsert({ source, origin });
      }
      if (!saved || !saved.id) throw Object.assign(new Error('合并替换一致性校验失败：目标书源未写入'), { code: 'MERGE_CONSISTENCY_FAILED' });

      let baselineProtected = false;
      if (preserveSuccess && baseline && baseline.identity_key === key && rulesCompatible(baseline.source, source)
          && validateS0(source).length === 0) {
        const baseGroup = stripAutoFailTags(splitGroups(String(source.bookSourceGroup || ''))).join(',');
        this._prepare(`
          UPDATE book_sources SET last_validated_at=?, last_validated_at_ms=?,
            verdict='valid', disposition='ENABLE', all_four_pass=1, group_name=? WHERE id=?
        `).run(baseline.last_validated_at, baseline.last_validated_at_ms,
          mergeFailGroup(baseGroup, '', true), saved.id);
        baselineProtected = true;
      }

      // 一致性校验：目标存在、身份唯一、计数符合预期、旧行已清理
      const target = this.get(saved.id);
      if (!target) throw Object.assign(new Error('合并替换一致性校验失败：目标记录丢失'), { code: 'MERGE_CONSISTENCY_FAILED' });
      if (target.identity_key !== key) throw Object.assign(new Error('合并替换一致性校验失败：目标身份键不一致'), { code: 'MERGE_CONSISTENCY_FAILED' });
      const afterCount = this._prepare('SELECT COUNT(*) AS c FROM book_sources').get().c;
      const insertedNew = !keep && saved.updated === false;
      const expectedCount = beforeCount - deleted + (insertedNew ? 1 : 0);
      if (afterCount !== expectedCount) {
        throw Object.assign(new Error(`合并替换一致性校验失败：记录数 ${afterCount} != 预期 ${expectedCount}`), { code: 'MERGE_CONSISTENCY_FAILED' });
      }
      for (const rid of deletedIds) {
        if (this._prepare('SELECT 1 AS x FROM book_sources WHERE id=?').get(rid)) {
          throw Object.assign(new Error('合并替换一致性校验失败：旧记录未删除 #' + rid), { code: 'MERGE_CONSISTENCY_FAILED' });
        }
      }
      const sameKeyCount = this._prepare('SELECT COUNT(*) AS c FROM book_sources WHERE identity_key=?').get(key).c;
      if (sameKeyCount !== 1) throw Object.assign(new Error('合并替换一致性校验失败：同一身份键存在多条记录'), { code: 'MERGE_CONSISTENCY_FAILED' });

      return {
        item: this.get(saved.id),
        replaced_ids: oldRows.map((r) => r.id),
        deleted_ids: deletedIds,
        deleted_count: deleted,
        kept_id: keep ? keep.id : null,
        baseline_protected: baselineProtected,
        baseline_id: baseline ? baseline.id : null,
      };
    });
  }

  /**
   * 历史数据回填：只改 group_name 列，幂等可重跑；整批在一个事务中完成。
   */
  backfillFailGroups(labelFn) {
    if (typeof labelFn !== 'function') return 0;
    return this.withTransaction(() => {
      const rows = this.list();
      const stmt = this._prepare('UPDATE book_sources SET group_name=? WHERE id=?');
      const GENERIC_PARTIAL = AUTO_FAIL_PREFIX + '部分链路失败';
      let updated = 0;
      for (const r of rows) {
        if (!r.last_checked_at) continue;
        if (r.disposition === 'ENABLE' && r.verdict === 'valid') continue;
        const label = labelFn(r.result || { verdict: r.verdict, disposition: r.disposition, all_four_pass: r.all_four_pass }, r);
        if (!label) continue;
        const cur = String(r.group_name || '');
        const autoTags = splitGroups(cur).filter((g) => g.startsWith(AUTO_FAIL_PREFIX));
        if (autoTags.length) {
          const moreSpecific = autoTags.length === 1 && autoTags[0] === GENERIC_PARTIAL
            && label !== '部分链路失败' && String(label).startsWith('部分链路失败');
          if (!moreSpecific) continue;
          const base = stripAutoFailTags(splitGroups(cur)).join(',');
          const group = mergeFailGroup(base, label, false);
          if (group && group !== cur) { stmt.run(group, r.id); this._noteChange(r.id); updated += 1; }
          continue;
        }
        const group = mergeFailGroup(cur, label, false);
        if (group && group !== cur) { stmt.run(group, r.id); this._noteChange(r.id); updated += 1; }
      }
      return updated;
    });
  }

  /** 从历史校验报告回填元数据；不覆盖库中已有的更新时间与成功时间点。 */
  importValidation(id, rec) {
    this._ensureOpen();
    const ok = isSuccess(rec);
    const checkedAt = rec.checked_at || null;
    const ms = ok && checkedAt ? Date.parse(checkedAt) : null;
    const summary = {
      verdict: rec.verdict, disposition: rec.disposition, error_kind: rec.error_kind,
      all_four_pass: Boolean(rec.all_four_pass), checked_at: checkedAt,
      human_explanation: rec.human_explanation, suggestion: rec.suggestion,
      prior_tags: rec.prior_tags, latency_ms: rec.latency_ms, http_status: rec.http_status,
      source_id: rec.source_id, rules_hash: rec.rules_hash,
    };
    assertSafeText(JSON.stringify(summary));
    this._prepare(`
      UPDATE book_sources SET
        last_checked_at=COALESCE(last_checked_at, ?),
        last_validated_at=CASE WHEN last_validated_at IS NULL THEN ? ELSE last_validated_at END,
        last_validated_at_ms=CASE WHEN last_validated_at_ms IS NULL THEN ? ELSE last_validated_at_ms END,
        verdict=?,
        disposition=?,
        all_four_pass=?,
        report_json=CASE WHEN report_json IS NULL THEN ? ELSE report_json END
      WHERE id=?
    `).run(checkedAt, ok ? checkedAt : null, Number.isFinite(ms) ? ms : null,
      String(rec.verdict || 'unknown'), String(rec.disposition || 'REVIEW'),
      rec.all_four_pass ? 1 : 0, JSON.stringify(summary), Number(id));
    this._noteChange(id);
    return this.get(id);
  }

  /**
   * 合并手机客户端（酷阅 / Legado）导出的校验结果；整批在一个事务中完成，失败完整回滚。
   */
  /** 读取客户端校验合并所需的窄行；批量时由 applyClientValidation 预取进 cache，避免逐条 SELECT *。 */
  _loadClientRow(id, cache) {
    if (cache && cache.has(id)) return cache.get(id);
    const row = this._prepare('SELECT id, group_name, source_json, source_hash FROM book_sources WHERE id=?').get(id);
    if (cache && row) cache.set(id, row);
    return row;
  }

  applyClientValidation(entries, { source = 'client', checkedAt = null, skipBackup = false } = {}) {
    const now = checkedAt || new Date().toISOString();
    const ms = Date.parse(now);
    const list = Array.isArray(entries) ? entries : [];
    if (!list.length) return { source, checked_at: now, total: 0, updated: 0, success: 0, failed: 0, skipped: 0, ids: [] };
    this._autoBackup('apply-client-validation', { skipBackup });
    return this.withTransaction(() => {
      const updateWithSource = this._prepare(`
        UPDATE book_sources SET last_checked_at=?, last_validated_at=?, last_validated_at_ms=?,
          verdict=?, disposition=?, all_four_pass=?, report_json=?, log_md=?, prompt_md=?, updated_at=?, group_name=?,
          source_json=?, source_hash=?
        WHERE id=?
      `);
      const updateNoSource = this._prepare(`
        UPDATE book_sources SET last_checked_at=?, last_validated_at=?, last_validated_at_ms=?,
          verdict=?, disposition=?, all_four_pass=?, report_json=?, log_md=?, prompt_md=?, updated_at=?, group_name=?
        WHERE id=?
      `);
      // 一次预取本批涉及的窄行（id/分组/源 JSON/哈希），不再逐条读取并解析大 report_json/log_md
      const rowCache = new Map();
      const wanted = [...new Set(list.map((e) => Number(e.id)).filter(Number.isInteger))];
      for (let off = 0; off < wanted.length; off += 500) {
        const chunk = wanted.slice(off, off + 500);
        const ph = chunk.map(() => '?').join(',');
        const rows = this._prepare(`SELECT id, group_name, source_json, source_hash FROM book_sources WHERE id IN (${ph})`).all(...chunk);
        for (const r of rows) rowCache.set(r.id, r);
      }
      const updatedIds = [];
      let success = 0, failed = 0, skipped = 0;
      for (const e of list) {
        const id = Number(e.id);
        const row = this._loadClientRow(id, rowCache);
        if (!row) { skipped += 1; continue; }
        const ok = Boolean(e.ok);
        const rawGroups = Array.isArray(e.failGroups) ? e.failGroups.map((g) => String(g || '').trim()).filter(Boolean) : [];
        const groups = ok ? [] : (rawGroups.length ? rawGroups : ['客户端校验未通过']);
        const label = ok ? '' : groups[0].slice(0, 40);
        const clientError = redactDeep(String(e.clientError || '')).slice(0, 200);
        const clientGroup = redactDeep(String(e.clientGroup || '')).slice(0, 160);
        const result = {
          verdict: ok ? 'valid' : 'unknown',
          disposition: ok ? 'ENABLE' : 'REVIEW',
          error_kind: ok ? null : label,
          authoritative: true,
          source,
          all_four_pass: ok,
          failed_stages: [],
          failed_stage_labels: [],
          kuyue_groups: groups,
          stage_matrix: {},
          checked_at: now,
          duration_ms: 0,
          human_explanation: ok
            ? '手机客户端校验通过（分组未标记失效）'
            : `手机客户端校验未通过：${groups.join('、')}`,
          client: { group: clientGroup, error: clientError },
        };
        const resultJson = JSON.stringify(result);
        assertSafeText(resultJson);
        const baseTokens = stripAutoFailTags(splitGroups(row.group_name)).filter((g) => !CLIENT_FAIL_TOKEN_RE.test(g));
        const base = baseTokens.join(',');
        const group = ok ? base : mergeFailGroup(base, label, false);
        const sourceObj = JSON.parse(row.source_json);
        const srcGroupTokens = splitGroups(sourceObj.bookSourceGroup);
        const cleanSrcGroupTokens = srcGroupTokens.filter((g) => !CLIENT_FAIL_TOKEN_RE.test(g));
        const sourceChanged = cleanSrcGroupTokens.length !== srcGroupTokens.length;
        let sourceJson = row.source_json;
        let sourceHashValue = row.source_hash;
        if (sourceChanged) {
          const nextSource = { ...sourceObj, bookSourceGroup: cleanSrcGroupTokens.join(',') };
          sourceJson = JSON.stringify(nextSource);
          sourceHashValue = sourceHash(nextSource);
        }
        const logMd = [
          '# 手机客户端校验结果',
          '',
          `- 来源：${source}`,
          `- 导入时间：${now}`,
          `- 结果：${ok ? '通过（未标记失效）' : '未通过'}`,
          ok ? null : `- 失败原因：${groups.join('、')}`,
          clientGroup ? `- 客户端分组：${clientGroup}` : null,
          clientError ? `- 客户端报错：${clientError}` : null,
        ].filter((x) => x !== null).join('\n') + '\n';
        const baseParams = [now, ok ? now : null, ok ? ms : null,
          result.verdict, result.disposition, ok ? 1 : 0,
          resultJson, logMd, '', now, group];
        const changes = sourceChanged
          ? updateWithSource.run(...baseParams, sourceJson, sourceHashValue, row.id).changes
          : updateNoSource.run(...baseParams, row.id).changes;
        if (changes !== 1) throw Object.assign(new Error('客户端校验合并一致性校验失败 #' + row.id), { code: 'CLIENT_MERGE_CONSISTENCY_FAILED' });
        rowCache.set(row.id, { ...row, group_name: group, source_json: sourceJson, source_hash: sourceHashValue });
        if (ok) success += 1; else failed += 1;
        this._noteChange(row.id);
        updatedIds.push(row.id);
      }
      return {
        source, checked_at: now,
        total: list.length, updated: success + failed,
        success, failed, skipped, ids: updatedIds,
      };
    });
  }

  /** 修改分组：分组不属于规则字段，不清除已校验成功时间点，自动标签仅留在分组列。 */
  updateGroup(id, groupName) {
    return this.withTransaction(() => {
      const groups = splitGroups(String(groupName ?? '')).filter((g) => !isAutoTag(g));
      const updated = this.setRowGroups(id, groups);
      this.syncGroupsForName(updated.group_name);
      return updated;
    });
  }

  /** 分组总览：用户分组（含顺序、成功/未通过数）+ 自动标签统计 + 未分组数。 */
  groupStats() {
    this._ensureOpen();
    // SQL 先按 group_name 聚合（种子库 1768 行 → 约 327 组），再在 JS 里拆分逗号分组，
    // 避免逐行读取并重复拆分；成功判定直接由 SQL 汇总。
    const rows = this._prepare(`
      SELECT group_name,
        COUNT(*) AS row_count,
        SUM(CASE WHEN last_validated_at_ms IS NOT NULL AND disposition='ENABLE' AND verdict='valid' THEN 1 ELSE 0 END) AS success_count
      FROM book_sources GROUP BY group_name
    `).all();
    const catalog = this._prepare('SELECT name, sort_order FROM book_groups ORDER BY sort_order ASC, name ASC').all();
    const order = new Map(catalog.map((r, i) => [r.name, r.sort_order ?? i]));
    const users = new Map();
    const autos = new Map();
    let ungrouped = 0;
    for (const row of rows) {
      const rowCount = Number(row.row_count) || 0;
      const successCount = Number(row.success_count) || 0;
      const tokens = splitGroups(row.group_name);
      const u = tokens.filter((g) => !isAutoTag(g));
      if (!u.length) ungrouped += rowCount;
      for (const g of u) {
        const cur = users.get(g) || { name: g, count: 0, successful: 0, failed: 0, sort_order: order.get(g) ?? 9999 };
        cur.count += rowCount;
        cur.successful += successCount;
        cur.failed += rowCount - successCount;
        users.set(g, cur);
      }
      for (const g of tokens.filter(isAutoTag)) {
        const cur = autos.get(g) || { name: g, count: 0, kind: g.startsWith(AUTO_FAIL_PREFIX) ? 'fail' : 'audit' };
        cur.count += rowCount;
        autos.set(g, cur);
      }
    }
    for (const c of catalog) if (!users.has(c.name)) users.set(c.name, { name: c.name, count: 0, successful: 0, failed: 0, sort_order: c.sort_order });
    return {
      groups: [...users.values()].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'zh')),
      auto_tags: [...autos.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh')),
      ungrouped,
    };
  }

  /** 新建空分组（幂等）。 */
  createGroup(name) {
    const clean = assertValidGroupName(name);
    return this.withTransaction(() => {
      this.syncGroupCatalog();
      const exists = this._prepare('SELECT name FROM book_groups WHERE name=?').get(clean);
      if (exists) return { name: clean, created: false };
      const order = (this._prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM book_groups').get().m ?? -1) + 1;
      this._prepare('INSERT INTO book_groups (name, sort_order, created_at) VALUES (?, ?, ?)').run(clean, order, new Date().toISOString());
      return { name: clean, created: true };
    });
  }

  /** 重命名分组：同步所有书源分组列与书源 JSON；目标已存在则合并。 */
  renameGroup(from, to, { skipBackup = false } = {}) {
    const src = assertValidGroupName(from);
    const dst = assertValidGroupName(to);
    if (src === dst) return { renamed: 0, from: src, to: dst };
    this._autoBackup('rename-group', { skipBackup });
    return this.withTransaction(() => {
      // 先用 LIKE 粗筛可能包含该分组的行，只取命中行需要的列，避免全表读取与逐条二次查询
      const like = '%' + escapeLike(src) + '%';
      const rows = this._prepare("SELECT id, group_name, source_json FROM book_sources WHERE group_name LIKE ? ESCAPE '\\'").all(like);
      const targets = rows.filter((r) => userGroupsOf(r).includes(src));
      for (const r of targets) {
        const users = [...new Set(userGroupsOf(r).map((g) => (g === src ? dst : g)))];
        this.setRowGroups(r.id, users, { preloadedRow: r, returnItem: false });
      }
      const old = this._prepare('SELECT name, sort_order FROM book_groups WHERE name=?').get(src);
      const exists = this._prepare('SELECT name FROM book_groups WHERE name=?').get(dst);
      if (old && !exists) this._prepare('UPDATE book_groups SET name=? WHERE name=?').run(dst, src);
      else if (old && exists) this._prepare('DELETE FROM book_groups WHERE name=?').run(src);
      else this.createGroup(dst);
      return { renamed: targets.length, from: src, to: dst };
    });
  }

  /** 删除分组：从所有书源移除该标签（可选移入目标分组），并删除分组清单条目。 */
  deleteGroup(name, moveTo = '', { skipBackup = false } = {}) {
    const src = assertValidGroupName(name);
    const dst = moveTo ? assertValidGroupName(moveTo) : '';
    if (dst && dst === src) throw Object.assign(new Error('目标分组不能与待删除分组相同'), { status: 400, code: 'VALIDATION_ERROR' });
    this._autoBackup('delete-group', { skipBackup });
    return this.withTransaction(() => {
      const like = '%' + escapeLike(src) + '%';
      const rows = this._prepare("SELECT id, group_name, source_json FROM book_sources WHERE group_name LIKE ? ESCAPE '\\'").all(like);
      const targets = rows.filter((r) => userGroupsOf(r).includes(src));
      for (const r of targets) {
        const users = [...new Set(userGroupsOf(r).filter((g) => g !== src).concat(dst ? [dst] : []))];
        this.setRowGroups(r.id, users, { preloadedRow: r, returnItem: false });
      }
      this._prepare('DELETE FROM book_groups WHERE name=?').run(src);
      if (dst) this.createGroup(dst);
      return { removed: targets.length, from: src, moved_to: dst || null };
    });
  }

  /** 管理分组显示顺序。 */
  reorderGroups(orderedNames = []) {
    const names = [...new Set(orderedNames.map(assertValidGroupName))];
    return this.withTransaction(() => {
      this.syncGroupCatalog();
      const all = this._prepare('SELECT name FROM book_groups ORDER BY sort_order ASC, name ASC').all().map((r) => r.name);
      const rest = all.filter((n) => !names.includes(n));
      const final = [...names.filter((n) => all.includes(n)), ...rest];
      const upd = this._prepare('UPDATE book_groups SET sort_order=? WHERE name=?');
      final.forEach((n, i) => upd.run(i, n));
      return { groups: final };
    });
  }

  /** 批量给选中书源设置/追加/移除用户分组；整批事务原子提交，自动标签原样保留。 */
  batchGroup({ ids = [], action = 'add', group = '' } = {}, { skipBackup = false } = {}) {
    if (!['set', 'add', 'remove'].includes(action)) throw Object.assign(new Error('action 仅支持 set / add / remove'), { status: 400, code: 'VALIDATION_ERROR' });
    const clean = assertValidGroupName(group);
    this._autoBackup('batch-group', { skipBackup });
    return this.withTransaction(() => {
      this.createGroup(clean);
      const set = [...new Set((ids || []).map(Number).filter(Number.isInteger))];
      // 一次预取待改行的分组与源 JSON，避免 setRowGroups 内逐条 SELECT
      const rowMap = new Map();
      for (let off = 0; off < set.length; off += 500) {
        const chunk = set.slice(off, off + 500);
        const ph = chunk.map(() => '?').join(',');
        const rows = this._prepare(`SELECT id, group_name, source_json FROM book_sources WHERE id IN (${ph})`).all(...chunk);
        for (const r of rows) rowMap.set(r.id, r);
      }
      const updated = [];
      for (const id of set) {
        const row = rowMap.get(id);
        if (!row) continue;
        const users = userGroupsOf(row);
        const next = action === 'set' ? [clean] : action === 'add' ? [...users, clean] : users.filter((g) => g !== clean);
        this.setRowGroups(id, next, { preloadedRow: row, returnItem: false });
        updated.push(id);
      }
      return { updated: updated.length, ids: updated, action, group: clean };
    });
  }

  /** 手工排序：把 ordered_ids 按给定顺序放回它们在全局序列中的原有位置，其他行相对位置不变。 */
  reorder(orderedIds = []) {
    const ids = [...new Set((orderedIds || []).map(Number).filter(Number.isInteger))];
    if (!ids.length) return { updated: 0, order: [] };
    return this.withTransaction(() => {
      this._noteFullChange(); // 排序位置变化无法靠单行补丁表达，整体失效缓存
      const rows = this._prepare('SELECT id, sort_order FROM book_sources ORDER BY sort_order ASC, id ASC').all();
      const all = rows.map((r) => r.id);
      const existing = new Set(all);
      const valid = ids.filter((id) => existing.has(id));
      if (!valid.length) return { updated: 0, order: [] };
      const subset = new Set(valid);
      const slots = [];
      all.forEach((id, idx) => { if (subset.has(id)) slots.push(idx); });
      const next = [...all];
      slots.forEach((slot, i) => { next[slot] = valid[i]; });
      // 优先只改动命中行占据的 sort_order 值（不触碰其他行，也不要求历史值连续）；
      // 命中行 sort_order 存在重复/并列时退回全表重排为 0..n-1，保证相对顺序严格一致。
      const slotRows = slots.map((idx) => rows[idx]);
      const strict = slotRows.every((r, j) => j === 0 || r.sort_order > slotRows[j - 1].sort_order);
      const oldOrder = new Map(rows.map((r) => [r.id, r.sort_order]));
      const changed = [];
      if (strict) {
        const values = slotRows.map((r) => r.sort_order);
        slots.forEach((slot, i) => {
          const id = valid[i];
          if (oldOrder.get(id) !== values[i]) changed.push([id, values[i]]);
        });
      } else {
        next.forEach((id, i) => { if (oldOrder.get(id) !== i) changed.push([id, i]); });
      }
      for (let off = 0; off < changed.length; off += 400) {
        const chunk = changed.slice(off, off + 400);
        const cases = chunk.map(() => 'WHEN ? THEN ?').join(' ');
        const ph = chunk.map(() => '?').join(',');
        const params = [];
        for (const [id, order] of chunk) params.push(id, order);
        for (const [id] of chunk) params.push(id);
        this._prepare(`UPDATE book_sources SET sort_order=CASE id ${cases} END WHERE id IN (${ph})`).run(...params);
      }
      return { updated: valid.length, order: valid };
    });
  }

  /** 删除书源（整批事务；重要操作前默认自动备份）。 */
  delete(ids, { skipBackup = false } = {}) {
    const list = [...new Set((ids || []).map(Number).filter(Number.isInteger))];
    if (!list.length) return 0;
    this._autoBackup('delete', { skipBackup });
    return this.withTransaction(() => this._deleteRows(list));
  }

  exportJson(items) {
    const out = (items || []).map((r) => (typeof r === 'number' ? this.get(r)?.source : r.source || r));
    return out.filter(Boolean);
  }

  stats(days = 3) {
    this._ensureOpen();
    const cutoff = Date.now() - Number(days) * DAY_MS;
    const row = this._prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN last_validated_at_ms IS NOT NULL AND disposition='ENABLE' AND verdict='valid' THEN 1 ELSE 0 END), 0) AS successful,
        COALESCE(SUM(CASE WHEN last_validated_at_ms IS NULL OR last_validated_at_ms < ? THEN 1 ELSE 0 END), 0) AS due,
        MAX(last_checked_at) AS last_checked_at
      FROM book_sources
    `).get(cutoff);
    // 成功口径拆解（只读 report_json，不改任何历史列，遵守 ADR-06）：
    // 历史成功基线中可能存在「复测失败但基线受保护」的诊断记录，不能与本地实测通过混为一谈。
    // SQL 侧只抽出拆解所需字段，避免把整份大 report_json 读进 JS 再 JSON.parse。
    const successRows = this._prepare(`
      SELECT CASE
        WHEN report_json IS NULL OR report_json = '' OR NOT json_valid(report_json) THEN NULL
        WHEN json_type(report_json) IN ('object', 'array')
          THEN json_extract(report_json, '$.verdict', '$.disposition', '$.source', '$.all_four_pass')
        ELSE report_json
      END AS r
      FROM book_sources
      WHERE last_validated_at_ms IS NOT NULL AND disposition='ENABLE' AND verdict='valid'
    `).all();
    let successful_local = 0, successful_client = 0, successful_diagnostic = 0, successful_baseline = 0;
    for (const sr of successRows) {
      let rep = null;
      if (sr.r) {
        try {
          if (sr.r[0] === '[') {
            const arr = JSON.parse(sr.r);
            rep = { verdict: arr[0], disposition: arr[1], source: arr[2], all_four_pass: arr[3] };
          } else {
            rep = JSON.parse(sr.r);
          }
        } catch (_) {}
      }
      if (rep && (rep.verdict !== 'valid' || rep.disposition !== 'ENABLE')) { successful_diagnostic++; continue; }
      if (rep && typeof rep.source === 'string' && rep.source.startsWith('client:')) successful_client++;
      else if (rep && rep.all_four_pass) successful_local++;
      else successful_baseline++;
    }
    return {
      total: Number(row.total) || 0,
      successful: Number(row.successful) || 0,
      successful_local, successful_client, successful_baseline, successful_diagnostic,
      due_not_successful_within_days: Number(row.due) || 0,
      days,
      last_checked_at: row.last_checked_at || null,
      db_path: this.dbPath,
    };
  }
}

module.exports = {
  LibraryStore, DEFAULT_DB, RUNTIME_DB, SEED_DB, DAY_MS,
  identityKey, sourceHash, isSuccess, AUTO_FAIL_PREFIX, mergeFailGroup,
  isRowSuccessItem, rulesCompatible, resolveBackupDir,
};
