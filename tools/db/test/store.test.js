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

test('基线成功保护：合并补齐空字段且低准确率校验失败时，已校验成功状态不被降级', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-baseline-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const base = sample('base', '成功基线');
    const a = store.upsert({ source: base, origin: 'test' });
    const dup = store.upsert({ source: { ...sample('dup', '重复源'), bookSourceUrl: base.bookSourceUrl + '#dup',
      ruleContent: { content: 'id.content@text', title: 'h1@text' } }, origin: 'test' });
    store.recordValidation(a.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    const before = store.get(a.id);
    assert.ok(before.last_validated_at_ms);

    // 合并结果：规则字段与原成功基线等价，仅补了空字段 title
    const merged = { ...base, bookSourceGroup: '综合书源',
      ruleContent: { content: 'id.content@text', title: 'h1@text' } };
    const rep = store.replaceGroupWithMerged({ ids: [a.id, dup.id], source: merged });
    assert.equal(rep.baseline_protected, true);
    assert.equal(rep.deleted_ids.length, 1);
    const after = store.get(a.id);
    assert.equal(after.last_validated_at_ms, before.last_validated_at_ms);
    assert.equal(after.verdict, 'valid');
    assert.equal(after.disposition, 'ENABLE');

    // 低准确率校验器误判失败：仅记录诊断报告，不清除成功时间点、不写失败分组标签
    const checked = store.recordValidation(a.id,
      { verdict: 'unknown', disposition: 'REVIEW', error_kind: 'EMPTY_SEARCH_RESULT', all_four_pass: false },
      { failGroup: '搜索词无匹配结果', preserveSuccess: rep.baseline_protected });
    assert.equal(checked.last_validated_at_ms, before.last_validated_at_ms);
    assert.equal(checked.verdict, 'valid');
    assert.equal(checked.disposition, 'ENABLE');
    assert.equal(checked.result.baseline_protected, true);
    assert.equal(checked.group_name, '综合书源');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('普通校验失败也不得降级已确定成功的书源（仅记录诊断报告）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-validate-protect-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: sample('ok', '成功源'), origin: 'test' });
    store.recordValidation(a.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    const before = store.get(a.id);
    const after = store.recordValidation(a.id,
      { verdict: 'rule_mismatch', disposition: 'QUARANTINE', error_kind: 'TOC_EMPTY', all_four_pass: false, kuyue_groups: ['搜索目录失效'] },
      { failGroup: '搜索目录失效' });
    assert.equal(after.last_validated_at_ms, before.last_validated_at_ms);
    assert.equal(after.verdict, 'valid');
    assert.equal(after.disposition, 'ENABLE');
    assert.equal(after.group_name, a.group_name);
    assert.equal(after.result.baseline_protected, true);
    // 显式允许降级时（例如人工确认规则已失效）仍可写入失败状态
    const forced = store.recordValidation(a.id,
      { verdict: 'rule_mismatch', disposition: 'QUARANTINE', all_four_pass: false },
      { failGroup: '搜索目录失效', preserveSuccess: false });
    assert.equal(forced.last_validated_at_ms, null);
    assert.equal(forced.disposition, 'QUARANTINE');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('分组管理：清单持久化、新建/重命名/删除迁移、批量打标签保留自动标签', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-groups-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: { ...sample('a'), bookSourceGroup: '综合书源' }, origin: 'test' });
    const b = store.upsert({ source: { ...sample('b'), bookSourceGroup: '漫画,综合书源' }, origin: 'test' });
    store.recordValidation(a.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    store.recordValidation(b.id, { verdict: 'rule_mismatch', disposition: 'QUARANTINE', all_four_pass: false }, { failGroup: '搜索失效' });
    assert.ok(store.get(b.id).group_name.includes('未通过:搜索失效'));

    const stats = store.groupStats();
    assert.deepEqual(stats.groups.map((g) => g.name), ['综合书源', '漫画']);
    assert.equal(stats.groups.find((g) => g.name === '综合书源').successful, 1);
    assert.ok(stats.auto_tags.some((t) => t.name === '未通过:搜索失效' && t.kind === 'fail'));

    store.createGroup('待整理');
    assert.equal(store.groupStats().groups.find((g) => g.name === '待整理').count, 0);
    store.reorderGroups(['漫画', '待整理', '综合书源']);
    assert.deepEqual(store.groupStats().groups.map((g) => g.name), ['漫画', '待整理', '综合书源']);

    const rep = store.renameGroup('综合书源', '综合小说');
    assert.equal(rep.renamed, 2);
    assert.equal(store.get(a.id).group_name, '综合小说');
    assert.equal(store.get(a.id).source.bookSourceGroup, '综合小说');
    assert.ok(store.get(b.id).group_name.includes('未通过:搜索失效'), '重命名不得丢失自动失败标签');
    assert.doesNotMatch(store.get(b.id).source.bookSourceGroup, /未通过:/, '自动标签不写进书源 JSON');
    assert.equal(store.get(a.id).last_validated_at_ms !== null, true, '改分组不清除成功时间');

    const batched = store.batchGroup({ ids: [a.id, b.id], action: 'add', group: '精选' });
    assert.equal(batched.updated, 2);
    assert.equal(store.get(a.id).group_name, '综合小说,精选');
    assert.ok(store.get(b.id).group_name.includes('未通过:搜索失效'));
    store.batchGroup({ ids: [b.id], action: 'remove', group: '精选' });
    assert.equal(store.get(b.id).group_name.includes('精选'), false);
    store.batchGroup({ ids: [a.id], action: 'set', group: '置顶组' });
    assert.equal(store.get(a.id).group_name, '置顶组');

    const del = store.deleteGroup('漫画', '其他');
    assert.equal(del.removed, 1);
    assert.equal(store.get(b.id).group_name.includes('其他'), true);
    assert.equal(store.get(b.id).group_name.includes('漫画'), false);
    assert.equal(store.groupStats().groups.some((g) => g.name === '漫画'), false);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('手工顺序：默认按 sort_order 展示与导出、子集重排不扰动其他行、旧库迁移保序', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-order-'));
  const dbPath = path.join(tmp, 'library.sqlite');
  const store = new LibraryStore(dbPath);
  try {
    const a = store.upsert({ source: sample('a'), origin: 'test' });
    const b = store.upsert({ source: sample('b'), origin: 'test' });
    const c = store.upsert({ source: sample('c'), origin: 'test' });
    const d = store.upsert({ source: sample('d'), origin: 'test' });
    assert.deepEqual(store.list().map((r) => r.id), [a.id, b.id, c.id, d.id]);

    // 只重排 [a, c, d] 的相对顺序：b 的位置不动
    store.reorder([d.id, a.id, c.id]);
    assert.deepEqual(store.list().map((r) => r.id), [d.id, b.id, a.id, c.id]);
    assert.deepEqual(store.exportJson(store.list()).map((s) => s.bookSourceName), ['源d', '源b', '源a', '源c']);
    assert.deepEqual(store.list({ sort: 'name' }).map((r) => r.name), ['源a', '源b', '源c', '源d']);
    assert.deepEqual(store.list({ sort: 'id' }).map((r) => r.id), [a.id, b.id, c.id, d.id]);
    store.close();

    // 模拟旧库（无 sort_order 列、无 book_groups 表）迁移：按原 updated_at DESC, id DESC 保序并登记分组
    const { DatabaseSync } = require('node:sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec('DROP INDEX IF EXISTS idx_bs_order');
    legacy.exec('ALTER TABLE book_sources DROP COLUMN sort_order');
    legacy.exec('DROP TABLE book_groups');
    // 真正的旧库尚无迁移元数据表（新库刚创建时已写入 schema_migrations/schema_version）
    legacy.exec('DROP TABLE IF EXISTS schema_migrations');
    legacy.exec('DROP TABLE IF EXISTS schema_version');
    legacy.exec('PRAGMA user_version = 0');
    legacy.exec("UPDATE book_sources SET group_name = '', updated_at = '2020-01-01T00:00:00.000Z' WHERE id IN (" + [a.id, b.id, d.id].join(',') + ')');
    legacy.exec("UPDATE book_sources SET group_name = '笔趣阁', updated_at = '2020-01-02T00:00:00.000Z' WHERE id = " + a.id);
    legacy.exec("UPDATE book_sources SET group_name = '综合书源,未通过:搜索失效', updated_at = '2020-01-03T00:00:00.000Z' WHERE id = " + c.id);
    legacy.close();

    const reopened = new LibraryStore(dbPath);
    assert.equal(reopened.list()[0].id, c.id, '旧库迁移应保持原展示顺序（updated_at DESC）');
    assert.deepEqual(reopened.groupStats().groups.map((g) => g.name), ['笔趣阁', '综合书源']);
    assert.equal(reopened.groupStats().auto_tags.some((t) => t.name === '未通过:搜索失效'), true);
    const added = reopened.upsert({ source: sample('e', '新源'), origin: 'test' });
    assert.equal(reopened.list().at(-1).id, added.id, '新入库追加到末尾');
    reopened.close();
  } finally { try { store.close(); } catch (_) {} fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('S0 确定性校验失败不得被成功基线保护豁免', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-s0-protect-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: sample('s0', '成功后被判非法'), origin: 'test' });
    store.recordValidation(a.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    const before = store.get(a.id);
    assert.ok(before.last_validated_at_ms);

    const after = store.recordValidation(a.id,
      { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', all_four_pass: false, s0_errors: ['bookSourceUrl 非法'] },
      { failGroup: 'CONTRACT_INVALID', preserveSuccess: true });
    assert.equal(after.verdict, 'invalid', 'S0 失败不得继续留在 valid');
    assert.equal(after.disposition, 'QUARANTINE', 'S0 失败不得继续留在 ENABLE');
    assert.equal(after.last_validated_at_ms, null, 'S0 失败应清除成功时间');
    assert.equal(after.last_validated_at, null);
    assert.match(after.group_name, /未通过:CONTRACT_INVALID/);
    assert.notEqual(after.result.baseline_protected, true, 'S0 失败不应标记 baseline_protected');

    // 合并替换路径同样不得为 S0 非法的合并结果保留成功基线
    const b = store.upsert({ source: sample('s0b', '合并目标'), origin: 'test' });
    store.recordValidation(b.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    const badMerged = { ...sample('s0b', '合并结果非法'), bookSourceUrl: '绿柠APP' };
    const rep = store.replaceGroupWithMerged({ ids: [b.id], source: badMerged });
    assert.equal(rep.baseline_protected, false, 'S0 非法的合并结果不得保留成功基线');
    assert.notEqual(rep.item.disposition, 'ENABLE');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('listForFilter summary 模式与完整解析的关键 report 字段一致', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-summary-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: sample('sum-a', '摘要模式书源A'), origin: 'test' });
    const report = {
      verdict: 'rule_mismatch', disposition: 'QUARANTINE', error_kind: 'PARTIAL_CHAIN', all_four_pass: false,
      failed_stages: ['search'], kuyue_groups: ['搜索失效'],
      stage_matrix: { search: { status: 'failed' }, info: { status: 'passed' } },
      steps: [{ field: 'x' }], log: [{ message: 'big' }], evidence: [{ url: 'https://e.com' }],
      checked_at: '2027-01-02T00:00:00.000Z',
    };
    store.recordValidation(a.id, report, { failGroup: '搜索失效', preserveSuccess: false });
    const full = store.listForFilter({ sort: 'manual' }).find((x) => x.id === a.id);
    const brief = store.listForFilter({ sort: 'manual', summary: true }).find((x) => x.id === a.id);
    for (const key of ['verdict', 'disposition', 'error_kind', 'all_four_pass', 'failed_stages', 'kuyue_groups', 'baseline_protected', 'checked_at']) {
      assert.deepEqual(brief.result[key], full.result[key], `result.${key} 应一致`);
    }
    assert.equal(brief.result.stage_matrix.search.status, 'failed');
    assert.equal(brief.result.steps, undefined, '摘要模式不携带 steps/log/evidence 大字段');
    assert.equal(brief.verdict, full.verdict);
    assert.equal(brief.all_four_pass, full.all_four_pass);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
