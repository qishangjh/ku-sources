'use strict';
/**
 * 把项目已有全部书源与历史校验结果一次性导入本地源库（可重复运行，幂等）。
 * 来源优先级与 scripts/split_verified.py 一致，按 identity_key 去重；
 * 校验结果从 reports/670-validation-report.json 回填，成功记录保留其原校验时间点。
 */
const fs = require('node:fs');
const path = require('node:path');
const { LibraryStore, identityKey } = require('./store');

const SOURCES_DIR = path.resolve(__dirname, '..', '..', 'sources');
const REPORTS_DIR = path.resolve(__dirname, '..', '..', 'reports');
const SOURCE_FILES = [
  'full-670-normalized.json',
  'manga.json',
  'all.json',
  'books.json',
  'excluded-389.json',
];
const REPORT_FILES = ['670-validation-report.json'];

function importExistingSources({ store, sourcesDir = SOURCES_DIR, reportsDir = REPORTS_DIR } = {}) {
  const reports = new Map();
  for (const name of REPORT_FILES) {
    const file = path.join(reportsDir, name);
    if (!fs.existsSync(file)) continue;
    const doc = JSON.parse(fs.readFileSync(file, 'utf-8'));
    for (const rec of doc.records || []) {
      if (rec && rec.identity_key && !reports.has(rec.identity_key)) reports.set(rec.identity_key, rec);
    }
  }
  // 重要批量写入前自动备份（仓库内置种子库/内存库/显式关闭自动备份时跳过或由 Store 拒绝）
  if (store.opts && store.opts.autoBackup !== false && store.dbPath !== ':memory:' && store.stats(3).total > 0) {
    try {
      store.createBackup({ reason: 'auto-pre-import-existing', triggerOp: 'import-existing' });
    } catch (e) {
      throw Object.assign(new Error('导入前自动备份失败，已取消导入：' + e.message), { code: 'BACKUP_FAILED', cause: e });
    }
  }
  // 整批导入在单个 SQLite 事务内完成：任何一条失败都完整回滚，不留下半导入状态
  return store.withTransaction(() => {
    let inserted = 0;
    let skipped = 0;
    let backfilled = 0;
    for (const name of SOURCE_FILES) {
      const file = path.join(sourcesDir, name);
      if (!fs.existsSync(file)) continue;
      const items = JSON.parse(fs.readFileSync(file, 'utf-8'));
      for (const source of (Array.isArray(items) ? items : [items])) {
        if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
        const key = identityKey(source);
        if (!source.bookSourceUrl) continue;
        const existing = store.getByKey(key);
        if (existing) { skipped++; continue; } // 首次出现优先（与 split_verified.py 一致）
        const saved = store.upsert({ source, origin: 'import:' + name, notes: `导入自 ${name}` });
        inserted++;
        const rec = reports.get(key);
        if (rec) {
          store.importValidation(saved.id, rec);
          backfilled++;
        }
      }
    }
    return { inserted, skipped, backfilled, stats: store.stats(3) };
  });
}

if (require.main === module) {
  const store = new LibraryStore();
  try {
    console.log(JSON.stringify(importExistingSources({ store }), null, 2));
  } finally { store.close(); }
}

module.exports = { importExistingSources, SOURCE_FILES, REPORT_FILES };
