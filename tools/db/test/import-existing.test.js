'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore, identityKey } = require('../store');
const { importExistingSources } = require('../import-existing');

test('导入项目已有全部源与历史校验结果（幂等、保留成功时间点）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-import-'));
  const srcDir = path.join(tmp, 'sources');
  const repDir = path.join(tmp, 'reports');
  fs.mkdirSync(srcDir); fs.mkdirSync(repDir);
  const good = { bookSourceName: '通过源', bookSourceUrl: 'https://a.example.com', bookSourceType: 0 };
  const bad = { bookSourceName: '隔离源', bookSourceUrl: 'https://b.example.com', bookSourceType: 0 };
  const extra = { bookSourceName: '旧库独有', bookSourceUrl: 'https://c.example.com', bookSourceType: 0 };
  fs.writeFileSync(path.join(srcDir, 'full-670-normalized.json'), JSON.stringify([good, bad]));
  fs.writeFileSync(path.join(srcDir, 'all.json'), JSON.stringify([good, extra]));
  fs.writeFileSync(path.join(repDir, '670-validation-report.json'), JSON.stringify({
    records: [
      { identity_key: identityKey(good), verdict: 'valid', disposition: 'ENABLE', all_four_pass: true, checked_at: '2026-12-27T09:20:00.000Z' },
      { identity_key: identityKey(bad), verdict: 'invalid', disposition: 'QUARANTINE', checked_at: '2026-12-27T09:20:00.000Z' },
    ],
  }));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const r1 = importExistingSources({ store, sourcesDir: srcDir, reportsDir: repDir });
    assert.equal(r1.inserted, 3);
    assert.equal(r1.backfilled, 2);
    assert.equal(r1.stats.total, 3);
    assert.equal(r1.stats.successful, 1);
    assert.equal(r1.stats.due_not_successful_within_days, 2);
    assert.equal(store.getByKey(identityKey(good)).last_validated_at, '2026-12-27T09:20:00.000Z');
    assert.equal(store.getByKey(identityKey(extra)).disposition, null);
    // 幂等重跑：不新增、不覆盖成功时间
    const r2 = importExistingSources({ store, sourcesDir: srcDir, reportsDir: repDir });
    assert.equal(r2.inserted, 0);
    assert.equal(r2.skipped, 4);
    assert.equal(r2.backfilled, 0);
    assert.equal(store.stats().successful, 1);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
