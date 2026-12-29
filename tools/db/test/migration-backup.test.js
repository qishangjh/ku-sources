'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { LibraryStore, SEED_DB } = require('../store');
const { runMigrations, MigrationError, getSchemaInfo } = require('../migrator');
const { inspectBackup } = require('../backup');

function tmpDir(prefix = 'booksource-mig-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function sample(id, name = `源${id}`) {
  return {
    bookSourceName: name, bookSourceUrl: `https://example.com/${id}`, bookSourceType: 0,
    searchUrl: `https://example.com/${id}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
}
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function createLegacyDb(dbPath, rows = []) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE book_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      identity_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', type INTEGER NOT NULL DEFAULT 0,
      group_name TEXT NOT NULL DEFAULT '', source_json TEXT NOT NULL, source_hash TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'web', notes TEXT NOT NULL DEFAULT '', template TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      last_checked_at TEXT, last_validated_at TEXT, last_validated_at_ms INTEGER,
      verdict TEXT, disposition TEXT, all_four_pass INTEGER, report_json TEXT, log_md TEXT, prompt_md TEXT
    );
  `);
  const ins = db.prepare(`INSERT INTO book_sources
    (identity_key,name,url,type,group_name,source_json,source_hash,origin,notes,template,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const r of rows) {
    const src = sample(r.id, r.name);
    ins.run(`${src.bookSourceUrl}|0`, r.name, src.bookSourceUrl, 0, r.group || '', JSON.stringify(src), 'h-' + r.id,
      'legacy', '', '', r.updated || '2020-01-01T00:00:00.000Z', r.updated || '2020-01-01T00:00:00.000Z');
  }
  db.close();
}

test('旧库自动迁移：新增 schema_version / 迁移记录 / 任务与备份表，迁移前自动备份且种子库只读', () => {
  const tmp = tmpDir();
  try {
    const seedHashBefore = sha256(SEED_DB);
    const dbPath = path.join(tmp, 'legacy.sqlite');
    createLegacyDb(dbPath, [
      { id: 'a', name: '旧源A', group: '综合书源', updated: '2020-01-01T00:00:00.000Z' },
      { id: 'b', name: '旧源B', group: '漫画,未通过:搜索失效', updated: '2020-01-02T00:00:00.000Z' },
    ]);
    const store = new LibraryStore(dbPath, { autoBackup: true });
    try {
      const info = store.schemaInfo();
      assert.equal(info.schema_version, 3);
      assert.deepEqual(info.migrations.map((m) => [m.version, m.status]), [[1, 'applied'], [2, 'applied'], [3, 'applied']]);
      assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 3);
      const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
      for (const t of ['book_sources', 'book_groups', 'schema_migrations', 'schema_version', 'jobs', 'job_items', 'backup_records']) {
        assert.ok(tables.includes(t), '缺少表 ' + t);
      }
      // 旧数据不丢、顺序保持 updated_at DESC、自动标签不入分组清单
      assert.equal(store.stats().total, 2);
      assert.deepEqual(store.list().map((r) => r.name), ['旧源B', '旧源A']);
      const gs = store.groupStats();
      assert.deepEqual(gs.groups.map((g) => g.name).sort(), ['漫画', '综合书源'].sort());
      assert.ok(gs.auto_tags.some((t) => t.name === '未通过:搜索失效'));
      // 迁移前自动备份存在且可校验，包含迁移前原始数据
      assert.ok(store.migrationReport.backup && store.migrationReport.backup.path, '应生成迁移前备份');
      assert.ok(fs.existsSync(store.migrationReport.backup.path));
      const inspected = inspectBackup(store.migrationReport.backup.path);
      assert.equal(inspected.ok, true);
      assert.equal(inspected.counts.book_sources, 2);
      assert.equal(inspected.tables.includes('schema_migrations'), false, '备份应是迁移前快照');
      // 备份记录已登记
      const rec = store.listBackups().find((b) => b.reason === 'pre-migration-v0-to-v3');
      assert.ok(rec, '备份元数据应登记到 backup_records');
      assert.equal(rec.trigger_op, 'migrate');
    } finally { store.close(); }
    assert.equal(sha256(SEED_DB), seedHashBefore, '打开用户库不得修改仓库内置种子库');
    assert.throws(() => new LibraryStore(SEED_DB), (e) => e.code === 'SEED_DB_READONLY');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('迁移失败：当前迁移完整回滚、记录 failed、后续迁移不执行；修复后可安全继续', () => {
  const tmp = tmpDir();
  try {
    const dbPath = path.join(tmp, 'migfail.sqlite');
    const backupDir = path.join(tmp, 'backups');
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE legacy_data (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO legacy_data (v) VALUES ('keep-me');");
    const mk = (v2bad) => [
      { version: 1, name: 'create_m1', up(d) { d.exec('CREATE TABLE m1 (id INTEGER PRIMARY KEY)'); d.exec("INSERT INTO m1 VALUES (1)"); } },
      { version: 2, name: 'create_m2', up(d) { d.exec('CREATE TABLE m2 (id INTEGER PRIMARY KEY)'); if (v2bad) throw new Error('boom-v2'); } },
      { version: 3, name: 'create_m3', up(d) { d.exec('CREATE TABLE m3 (id INTEGER PRIMARY KEY)'); } },
    ];
    let err;
    try { runMigrations(db, { dbPath, backupDir, migrations: mk(true) }); } catch (e) { err = e; }
    assert.ok(err instanceof MigrationError);
    assert.equal(err.code, 'MIGRATION_FAILED');
    assert.equal(err.version, 2);
    assert.ok(err.backupPath && fs.existsSync(err.backupPath));
    assert.equal(inspectBackup(err.backupPath).ok, true);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    assert.ok(tables.includes('legacy_data'));
    assert.ok(tables.includes('m1'), 'v1 已成功提交应保留');
    assert.equal(tables.includes('m2'), false, '失败迁移内建表必须回滚');
    assert.equal(tables.includes('m3'), false, '失败后不得继续执行后续迁移');
    const info = getSchemaInfo(db);
    assert.equal(info.schema_version, 1);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
    assert.deepEqual(info.migrations.map((m) => [m.version, m.status]), [[1, 'applied'], [2, 'failed']]);
    assert.match(info.migrations.find((m) => m.version === 2).error, /boom-v2/);
    assert.equal(db.prepare('SELECT v FROM legacy_data WHERE id=1').get().v, 'keep-me');

    // 修复 v2 后重跑：从失败处继续，不重复执行已应用的 v1，最终到 v3
    const rep = runMigrations(db, { dbPath, backupDir, migrations: mk(false) });
    assert.deepEqual(rep.applied.map((x) => x.version), [2, 3]);
    assert.equal(getSchemaInfo(db).schema_version, 3);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
    const finalTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    assert.ok(finalTables.includes('m2') && finalTables.includes('m3'));
    db.close();
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('迁移保护：备份失败则拒绝迁移；已应用迁移 checksum 漂移则安全停止', () => {
  const tmp = tmpDir();
  try {
    // 1) 备份路径不可用（父路径是普通文件）→ 拒绝迁移且原库无任何改动
    const dbPath1 = path.join(tmp, 'nobackup.sqlite');
    const db1 = new DatabaseSync(dbPath1);
    db1.exec("CREATE TABLE book_sources (id INTEGER PRIMARY KEY); INSERT INTO book_sources VALUES (42);");
    const badBackupDir = path.join(tmp, 'not-a-dir');
    fs.writeFileSync(badBackupDir, 'x');
    assert.throws(
      () => runMigrations(db1, { dbPath: dbPath1, backupDir: badBackupDir, migrations: [{ version: 1, name: 'x', up(d) { d.exec('CREATE TABLE mx (id INTEGER)'); } }] }),
      (e) => e instanceof MigrationError && e.code === 'MIGRATION_BACKUP_FAILED',
    );
    const t1 = db1.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    assert.deepEqual(t1, ['book_sources'], '备份失败不得创建迁移元数据或业务表');
    assert.equal(db1.prepare('SELECT id FROM book_sources').get().id, 42);
    db1.close();

    // 2) 已应用迁移内容/名称变化导致 checksum 不一致 → 拒绝继续
    const dbPath2 = path.join(tmp, 'checksum.sqlite');
    const db2 = new DatabaseSync(dbPath2);
    runMigrations(db2, { migrations: [{ version: 1, name: 'origin_name', up(d) { d.exec('CREATE TABLE z (id INTEGER)'); } }] });
    assert.throws(
      () => runMigrations(db2, { migrations: [{ version: 1, name: 'changed_name', up(d) { d.exec('CREATE TABLE z (id INTEGER)'); } }] }),
      (e) => e instanceof MigrationError && e.code === 'MIGRATION_CHECKSUM_MISMATCH',
    );
    assert.equal(getSchemaInfo(db2).schema_version, 1);
    db2.close();
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('备份/恢复：原生备份完整性、二次确认、安全备份、损坏备份保护原库、恢复后失败回滚', () => {
  const tmp = tmpDir();
  try {
    const dbPath = path.join(tmp, 'library.sqlite');
    const store = new LibraryStore(dbPath, { autoBackup: false });
    try {
      const a = store.upsert({ source: sample('a') });
      const b = store.upsert({ source: sample('b') });
      const backup = store.createBackup({ reason: 'manual-test' });
      assert.ok(fs.existsSync(backup.path));
      assert.equal(backup.integrity, 'ok');
      assert.equal(backup.counts.book_sources, 2);
      assert.equal(backup.sha256, sha256(backup.path));
      assert.equal(store.verifyBackup(backup.filename).ok, true);
      assert.ok(store.listBackups().some((x) => x.filename === backup.filename));

      // 再写入一条后恢复：无 confirm 必须拒绝且数据不变
      store.upsert({ source: sample('c') });
      assert.equal(store.stats().total, 3);
      assert.throws(() => store.restoreFromBackup(backup.filename), (e) => e.code === 'RESTORE_CONFIRM_REQUIRED' && e.status === 400);
      assert.equal(store.stats().total, 3);
      // 确认恢复 → 回到 2 条，并自动生成恢复前安全备份
      const restored = store.restoreFromBackup(backup.filename, { confirm: true });
      assert.equal(restored.book_sources, 2);
      assert.equal(store.stats().total, 2);
      assert.equal(store.get(a.id).name, '源a');
      assert.equal(store.get(b.id).name, '源b');
      assert.equal(store.get(a.id + 2), null);
      const safety = store.listBackups().find((x) => x.filename === restored.safety_backup);
      assert.ok(safety, '应保留恢复前安全备份');
      assert.equal(store.verifyBackup(restored.safety_backup).ok, true);

      // 损坏备份：完整性校验失败，拒绝恢复且当前库保持不变
      const corruptName = 'backup-20200101000000000-corrupt-000000.sqlite';
      fs.writeFileSync(path.join(store.backupDir, corruptName), 'not a sqlite database');
      assert.equal(store.verifyBackup(corruptName).ok, false);
      assert.throws(() => store.restoreFromBackup(corruptName, { confirm: true }), (e) => e.code === 'BACKUP_CORRUPTED');
      assert.equal(store.stats().total, 2);
      assert.equal(store.get(a.id).name, '源a');

      // 恢复后置校验抛错 → 回滚到原数据库，不丢失原数据，也不提前删掉旧库文件
      const origSchemaInfo = store.schemaInfo.bind(store);
      store.schemaInfo = () => { throw new Error('simulated-post-restore-failure'); };
      try {
        assert.throws(() => store.restoreFromBackup(backup.filename, { confirm: true }), (e) => e.code === 'RESTORE_FAILED');
      } finally { store.schemaInfo = origSchemaInfo; }
      assert.equal(store.stats().total, 2, '恢复失败后原数据库保持不变');
      assert.equal(store.get(a.id).name, '源a');
      assert.equal(store.schemaInfo().schema_version, 3);
    } finally { store.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('备份保留策略、周期备份与重要写操作前自动备份', () => {
  const tmp = tmpDir();
  try {
    const dbPath = path.join(tmp, 'library.sqlite');
    const store = new LibraryStore(dbPath, { autoBackup: false });
    try {
      store.upsert({ source: sample('a') });
      const names = [];
      for (let i = 0; i < 4; i++) names.push(store.createBackup({ reason: 'keep-test-' + i, prune: false }).filename);
      assert.ok(store.listBackups().length >= 4);
      const pruned = store.pruneBackups({ keep: 2 });
      assert.ok(pruned.removed.length >= 2);
      assert.equal(store.listBackups().length, 2);
      assert.ok(store.listBackups().some((x) => x.filename === names[3]), '最新备份必须保留');
      assert.ok(store.listBackups().every((x) => x.exists));

    } finally { store.close(); }

    // 周期备份：独立备份目录，避免前面手动备份干扰时间窗口
    const periodicDir = path.join(tmp, 'periodic-backups');
    const storeP = new LibraryStore(path.join(tmp, 'periodic.sqlite'), { autoBackup: false, backupDir: periodicDir });
    try {
      storeP.upsert({ source: sample('p') });
      const now = Date.now();
      const p1 = storeP.createPeriodicBackup({ intervalHours: 1, now });
      assert.equal(p1.created, true, '首次周期备份应创建');
      const p2 = storeP.createPeriodicBackup({ intervalHours: 1, now: now + 60 * 1000 });
      assert.equal(p2.created, false, '未到间隔应跳过');
      assert.equal(p2.reason, 'not_due');
      const p3 = storeP.createPeriodicBackup({ intervalHours: 1, now: now + 3600 * 1000 + 5000 });
      assert.equal(p3.created, true, '超过间隔应再次创建');
    } finally { storeP.close(); }

    // 重要写操作前自动备份（删除前）
    const dbPath2 = path.join(tmp, 'auto.sqlite');
    const store2 = new LibraryStore(dbPath2, { autoBackup: true });
    try {
      const row = store2.upsert({ source: sample('z') });
      const before = store2.listBackups().length;
      store2.delete([row.id]);
      assert.equal(store2.stats().total, 0);
      const backups = store2.listBackups();
      assert.equal(backups.length, before + 1);
      const auto = backups.find((b) => b.reason === 'auto-pre-delete');
      assert.ok(auto, '删除前应自动备份');
      assert.equal(auto.counts.book_sources, 1);
      assert.equal(store2.verifyBackup(auto.filename).ok, true);
    } finally { store2.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('迁移 checksum 跨平台：LF/CRLF 行尾差异不误报，真实内容漂移仍拦截', () => {
  const tmp = tmpDir();
  try {
    const file = path.join(tmp, '001_cross_platform.js');
    const body = "module.exports = { version: 1, name: 'cross_platform', up(db) { db.exec('CREATE TABLE cp (id INTEGER)'); } };\n";
    fs.writeFileSync(file, body.replace(/\n/g, '\r\n'));
    const dbPath = path.join(tmp, 'crlf.sqlite');
    const db = new DatabaseSync(dbPath);
    runMigrations(db, { dbPath, migrationsDir: tmp });
    assert.equal(getSchemaInfo(db).schema_version, 1);
    const applied = db.prepare('SELECT checksum FROM schema_migrations WHERE version=1').get().checksum;
    assert.equal(applied, crypto.createHash('sha256').update(body).digest('hex'), '新库应登记 LF 规范 checksum');
    db.close();

    // 切换成 LF 后再打开同一库，不应因行尾差异报 checksum 漂移
    fs.writeFileSync(file, body);
    const db2 = new DatabaseSync(dbPath);
    assert.doesNotThrow(() => runMigrations(db2, { dbPath, migrationsDir: tmp }));
    db2.close();

    // 真正修改迁移内容后仍必须拒绝
    fs.writeFileSync(file, body + '// tampered\n');
    const db3 = new DatabaseSync(dbPath);
    assert.throws(
      () => runMigrations(db3, { dbPath, migrationsDir: tmp }),
      (e) => e instanceof MigrationError && e.code === 'MIGRATION_CHECKSUM_MISMATCH',
    );
    db3.close();
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
