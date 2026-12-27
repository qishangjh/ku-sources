'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore, DAY_MS } = require('../store');

function sample(id, name = `源${id}`) {
  return { bookSourceName: name, bookSourceUrl: `https://example.com/${id}`, bookSourceType: 0,
    searchUrl: `https://example.com/${id}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' } };
}

test('入库默认不导出；校验成功自动记录时间点；三天筛选与多选导出', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-db-'));
  const dbPath = path.join(tmp, 'library.sqlite');
  const store = new LibraryStore(dbPath);
  try {
    const a = store.upsert({ source: sample('a'), origin: 'url', notes: ['从表单提取'] });
    const b = store.upsert({ source: sample('b'), origin: 'upload' });
    assert.equal(store.stats().total, 2);
    assert.equal(store.stats().due_not_successful_within_days, 2);
    assert.equal(store.list({ scope: 'successful' }).length, 0);

    // 校验成功 → 自动写当前时间点
    store.recordValidation(a.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    const a2 = store.get(a.id);
    assert.ok(a2.last_validated_at);
    assert.ok(a2.last_validated_at_ms);
    assert.equal(store.stats().successful, 1);
    assert.equal(store.selectDue(3).length, 1);
    assert.equal(store.selectSuccessful()[0].id, a.id);
    assert.equal(store.exportJson(store.selectSuccessful())[0].bookSourceName, '源a');
    assert.equal(store.exportJson([b.id]).length, 1);

    // 修改分组不清除成功时间
    const grouped = store.updateGroup(a.id, '综合小说,综合书源');
    assert.equal(grouped.group_name, '综合小说,综合书源');
    assert.equal(grouped.source.bookSourceGroup, '综合小说,综合书源');
    assert.ok(grouped.last_validated_at);

    // 将成功时间人为回拨到 4 天前 → 进入「三天内未校验成功」队列
    store.db.prepare('UPDATE book_sources SET last_validated_at_ms=? WHERE id=?').run(Date.now() - 4 * DAY_MS, a.id);
    assert.equal(store.selectDue(3).length, 2);
    // 3 天内则不进队列
    store.db.prepare('UPDATE book_sources SET last_validated_at_ms=? WHERE id=?').run(Date.now() - DAY_MS, a.id);
    assert.equal(store.selectDue(3).length, 1);

    // 规则变更 → 清除成功时间，需重新校验
    const changed = sample('a', '源a-改版');
    changed.searchUrl = 'https://example.com/a/search?keyword={{key}}';
    const upd = store.upsert({ source: changed });
    assert.equal(upd.rules_changed, true);
    assert.equal(upd.last_validated_at, null);

    // 校验失败 → 不写成功时间
    store.recordValidation(b.id, { verdict: 'rule_mismatch', disposition: 'QUARANTINE', all_four_pass: false });
    assert.equal(store.get(b.id).last_validated_at, null);
    assert.equal(store.delete([b.id]), 1);
    assert.equal(store.stats().total, 1);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
