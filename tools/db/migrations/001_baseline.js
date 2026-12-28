'use strict';
/**
 * 迁移 001：基线 schema（兼容 b47af5c 及更早的旧库）。
 * - 新库：创建 book_sources / book_groups 与基础索引。
 * - 旧库：已有表保持不变；补齐 sort_order 并保持原展示顺序；同步用户分组清单。
 */
const AUTO_FAIL_PREFIX = '未通过:';
const AUTO_AUDIT_PREFIX = '审核:';

function splitGroups(name) {
  return String(name || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}
function isAutoTag(g) {
  return g.startsWith(AUTO_FAIL_PREFIX) || g.startsWith(AUTO_AUDIT_PREFIX);
}

module.exports = {
  version: 1,
  name: 'baseline_book_sources_and_groups',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS book_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        identity_key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        type INTEGER NOT NULL DEFAULT 0,
        group_name TEXT NOT NULL DEFAULT '',
        source_json TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        origin TEXT NOT NULL DEFAULT 'web',
        notes TEXT NOT NULL DEFAULT '',
        template TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_checked_at TEXT,
        last_validated_at TEXT,
        last_validated_at_ms INTEGER,
        verdict TEXT,
        disposition TEXT,
        all_four_pass INTEGER,
        report_json TEXT,
        log_md TEXT,
        prompt_md TEXT,
        sort_order INTEGER
      );
      CREATE TABLE IF NOT EXISTS book_groups (
        name TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);

    const cols = db.prepare('PRAGMA table_info(book_sources)').all().map((c) => c.name);
    if (!cols.includes('sort_order')) {
      db.exec('ALTER TABLE book_sources ADD COLUMN sort_order INTEGER');
      const rows = db.prepare('SELECT id FROM book_sources ORDER BY updated_at DESC, id DESC').all();
      const upd = db.prepare('UPDATE book_sources SET sort_order=? WHERE id=?');
      rows.forEach((r, i) => upd.run(i, r.id));
    }
    const nulls = db.prepare('SELECT id FROM book_sources WHERE sort_order IS NULL ORDER BY id ASC').all();
    if (nulls.length) {
      const max = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM book_sources').get().m;
      const upd = db.prepare('UPDATE book_sources SET sort_order=? WHERE id=?');
      nulls.forEach((r, i) => upd.run(max + 1 + i, r.id));
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_bs_validated ON book_sources(last_validated_at_ms);
      CREATE INDEX IF NOT EXISTS idx_bs_disposition ON book_sources(disposition);
      CREATE INDEX IF NOT EXISTS idx_bs_order ON book_sources(sort_order);
    `);

    // 把书源里出现的用户分组登记到 book_groups（自动标签不入库）
    const known = new Set(db.prepare('SELECT name FROM book_groups').all().map((r) => r.name));
    const ins = db.prepare('INSERT OR IGNORE INTO book_groups (name, sort_order, created_at) VALUES (?, ?, ?)');
    let order = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM book_groups').get().m;
    const now = new Date().toISOString();
    const rows = db.prepare('SELECT group_name FROM book_sources').all();
    for (const row of rows) {
      for (const g of splitGroups(row.group_name).filter((x) => !isAutoTag(x))) {
        if (known.has(g)) continue;
        known.add(g);
        ins.run(g, ++order, now);
      }
    }
  },
};
