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

test('合并结果替换重复组：同身份原地更新保留 id，其余删除；无同身份时先删后建', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-merge-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const s1 = sample('a', '画本阅读');
    const s2 = { ...sample('a', '话本小说'), bookSourceUrl: 'https://example.com/a#', bookSourceType: 0 };
    const s3 = { ...sample('a', '话本小说2'), bookSourceUrl: 'https://example.com/a?kw=1', bookSourceType: 0 };
    const r1 = store.upsert({ source: s1 });
    const r2 = store.upsert({ source: s2 });
    const r3 = store.upsert({ source: s3 });
    assert.equal(store.stats().total, 3);
    // 模拟旧记录已校验成功（保留行原地更新后应清除成功时间并标 stale）
    store.recordValidation(r1.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });

    const merged = { ...sample('a', '话本小说'), searchUrl: 'https://example.com/a/s?k={{key}}', bookSourceGroup: '综合书源' };
    const rep = store.replaceGroupWithMerged({ ids: [r1.id, r2.id, r3.id], source: merged, origin: 'merge' });
    assert.equal(rep.kept_id, r1.id, '同身份键的旧记录原地保留 id');
    assert.deepEqual(rep.deleted_ids.sort(), [r2.id, r3.id].sort());
    assert.equal(store.stats().total, 1);
    const kept = store.get(r1.id);
    assert.equal(kept.name, '话本小说');
    assert.equal(kept.group_name, '综合书源');
    assert.equal(kept.last_validated_at, null, '规则变更后成功时间失效');
    assert.equal(kept.verdict, 'stale');

    // 合并结果的 identity_key 与旧记录都不同 → 旧记录全部删除，新身份入库
    const a = store.upsert({ source: sample('x', '旧X') });
    const b = store.upsert({ source: sample('y', '旧Y') });
    const rep2 = store.replaceGroupWithMerged({ ids: [a.id, b.id], source: sample('z', '新Z'), origin: 'merge' });
    assert.equal(rep2.kept_id, null);
    assert.equal(rep2.deleted_count, 2);
    assert.equal(store.get(a.id), null);
    assert.equal(store.get(b.id), null);
    assert.equal(rep2.item.name, '新Z');
    assert.equal(store.stats().total, 2);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('历史失败记录回填分组标签：只补缺失的「未通过:<失败类型>」，不写书源 JSON，幂等', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-backfill-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: { ...sample('a', '失败旧记录'), bookSourceGroup: '综合书源' }, origin: 'test' });
    const b = store.upsert({ source: sample('b', '成功记录'), origin: 'test' });
    const c = store.upsert({ source: { ...sample('c', '已有标签'), bookSourceGroup: '综合书源' }, origin: 'test' });
    // a：旧校验失败但 group_name 只有原分组（无标签）
    store.db.prepare("UPDATE book_sources SET last_checked_at=?, verdict=?, disposition=?, report_json=? WHERE id=?").run(
      new Date().toISOString(), 'unknown', 'REVIEW',
      JSON.stringify({ verdict: 'unknown', disposition: 'REVIEW', error_kind: 'CSS_TOKEN_MISS', kuyue_groups: ['网站失效'] }), a.id);
    // b：校验成功不应回填
    store.recordValidation(b.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    // c：已有标签不应重复追加
    store.recordValidation(c.id, { verdict: 'unknown', disposition: 'REVIEW', all_four_pass: false, kuyue_groups: ['搜索失效'] }, { failGroup: '搜索失效' });

    const labelFn = (result) => (Array.isArray(result.kuyue_groups) && result.kuyue_groups[0]) || result.error_kind || '';
    const fixed = store.backfillFailGroups(labelFn);
    assert.equal(fixed, 1);
    assert.equal(store.get(a.id).group_name, '综合书源,未通过:网站失效');
    assert.equal(store.get(a.id).source.bookSourceGroup, '综合书源', '不写进书源 JSON');
    assert.equal(store.get(b.id).group_name, '');
    assert.equal(store.get(c.id).group_name, '综合书源,未通过:搜索失效', '已有标签不重复追加');
    assert.equal(store.backfillFailGroups(labelFn), 0, '幂等可重跑');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('回填升级：笼统的「未通过:部分链路失败」升级为具体链路（如 部分链路失败（目录））', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-upgrade-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: { ...sample('a', '部分链路旧记录'), bookSourceGroup: '综合书源' }, origin: 'test' });
    store.recordValidation(a.id, { verdict: 'unknown', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN', all_four_pass: false, kuyue_groups: [] }, { failGroup: '部分链路失败' });
    assert.equal(store.get(a.id).group_name, '综合书源,未通过:部分链路失败');
    assert.equal(store.backfillFailGroups(() => '部分链路失败（目录）'), 1);
    assert.equal(store.get(a.id).group_name, '综合书源,未通过:部分链路失败（目录）');
    assert.equal(store.get(a.id).source.bookSourceGroup, '综合书源', '只改分组列，不写书源 JSON');
    assert.equal(store.backfillFailGroups(() => '部分链路失败（目录）'), 0, '幂等');
    // 已有的具体标签不会被其它原因覆盖
    assert.equal(store.backfillFailGroups(() => '部分链路失败（搜索、正文）'), 0);
    assert.equal(store.get(a.id).group_name, '综合书源,未通过:部分链路失败（目录）');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
