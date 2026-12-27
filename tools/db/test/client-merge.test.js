'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../store');
const { parseClientSource, planClientMerge, extractErrorComment, normalizeClientError } = require('../client-merge');

function src(url, group = '', { name = '源', type = 0, comment = '' } = {}) {
  return { bookSourceName: name, bookSourceUrl: url, bookSourceType: type, bookSourceGroup: group, bookSourceComment: comment };
}
function local(url, { name = '源', type = 0, group = '综合书源' } = {}) {
  return { bookSourceName: name, bookSourceUrl: url, bookSourceType: type, bookSourceGroup: group,
    searchUrl: url + '/s?q={{key}}',
    ruleSearch: { bookList: '@css:tr', name: 'a@text', bookUrl: 'a@href' },
    ruleToc: { chapterList: '@css:a' }, ruleContent: { content: 'id.c@text' } };
}

test('客户端解析：未标失效即成功；标失效/校验超时即失败；Error 注释可单独判失败', () => {
  const ok = parseClientSource(src('https://a.com', '综合书源,📖 小说'));
  assert.equal(ok.ok, true);
  assert.equal(ok.okByGroup, true);
  assert.deepEqual(ok.failGroups, []);

  const f1 = parseClientSource(src('https://b.com', '发现失效,📖 小说,搜索失效'));
  assert.equal(f1.ok, false);
  assert.deepEqual(f1.failTokens, ['发现失效', '搜索失效']);
  assert.deepEqual(f1.failGroups, ['发现失效', '搜索失效'], '保留客户端多个失效标签');

  const f2 = parseClientSource(src('https://c.com', '综合书源,校验超时'));
  assert.equal(f2.ok, false);
  assert.deepEqual(f2.failGroups, ['校验超时']);

  const errOnly = parseClientSource(src('https://d.com', '综合书源', { type: 3, comment: '// Error: 下载链接为空\n\n//说明' }));
  assert.equal(errOnly.okByGroup, true, '分组未标失效');
  assert.equal(errOnly.ok, false, '但注释带 Error，默认也判失败');
  assert.deepEqual(errOnly.failGroups, ['下载链接为空']);
  // 只看分组口径
  const groupOnly = parseClientSource(src('https://d.com', '综合书源', { type: 3, comment: '// Error: 下载链接为空' }), { groupOnly: true });
  assert.equal(groupOnly.ok, true);
  assert.equal(extractErrorComment('正常说明\n// Error: timeout'), '');
  assert.equal(normalizeClientError('Timed out waiting for 60000 ms'), '校验超时');
});

test('合并规划：按 identity_key 匹配，未命中的给出归一化候选', () => {
  const rows = [
    { id: 1, identity_key: 'https://a.com|0', name: 'A', url: 'https://a.com', type: 0 },
    { id: 2, identity_key: 'https://b.com|0', name: 'B', url: 'https://b.com', type: 0 },
    { id: 3, identity_key: 'https://c.com|0', name: 'C', url: 'https://c.com', type: 0 },
  ];
  const exportList = [
    src('https://a.com', '综合书源'),
    src('https://b.com', '综合书源,搜索失效'),
    src('https://b.com#变体', '综合书源'),
  ];
  const plan = planClientMerge(exportList, rows);
  assert.equal(plan.summary.matched, 2);
  assert.equal(plan.summary.success, 1);
  assert.equal(plan.summary.failed, 1);
  assert.equal(plan.entries[0].id, 1);
  assert.equal(plan.entries[0].ok, true);
  assert.equal(plan.entries[1].id, 2);
  assert.deepEqual(plan.entries[1].failGroups, ['搜索失效']);
  assert.equal(plan.unmatched.length, 1);
  assert.equal(plan.unmatched[0].candidates[0].id, 2, '带 # 后缀的变体给出同站点候选');
});

test('写库：成功清掉旧失败标签并写成功时间；失败按客户端原因替换自动失败标签；不改书源 JSON', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-client-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const a = store.upsert({ source: { ...local('https://a.com', { name: 'A' }), bookSourceGroup: '综合书源' }, origin: 'test' });
    const b = store.upsert({ source: { ...local('https://b.com', { name: 'B' }), bookSourceGroup: '综合书源' }, origin: 'test' });
    // 先制造旧的本地校验失败标签
    store.recordValidation(a.id, { verdict: 'unknown', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN', all_four_pass: false, kuyue_groups: [] }, { failGroup: '部分链路失败' });
    store.recordValidation(b.id, { verdict: 'unknown', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN', all_four_pass: false, kuyue_groups: [] }, { failGroup: '网站失效' });
    assert.equal(store.get(a.id).group_name, '综合书源,未通过:部分链路失败');
    assert.equal(store.get(b.id).group_name, '综合书源,未通过:网站失效');

    const res = store.applyClientValidation([
      { id: a.id, ok: true, failGroups: [], clientGroup: '综合书源', clientError: '' },
      { id: b.id, ok: false, failGroups: ['搜索目录失效', '发现失效'], clientGroup: '综合书源,搜索目录失效,发现失效', clientError: '搜索目录失效, 发现失效' },
      { id: 999, ok: true, failGroups: [] },
    ], { source: 'client:test.json', checkedAt: '2026-12-28T00:00:00.000Z' });
    assert.equal(res.updated, 2);
    assert.equal(res.success, 1);
    assert.equal(res.failed, 1);
    assert.equal(res.skipped, 1);

    const a2 = store.get(a.id);
    assert.equal(a2.verdict, 'valid');
    assert.equal(a2.disposition, 'ENABLE');
    assert.equal(a2.last_validated_at, '2026-12-28T00:00:00.000Z');
    assert.equal(a2.last_validated_at_ms, Date.parse('2026-12-28T00:00:00.000Z'));
    assert.equal(a2.group_name, '综合书源', '成功清除未通过标签');
    assert.equal(a2.result.source, 'client:test.json');
    assert.equal(a2.result.kuyue_groups.length, 0);
    assert.equal(a2.source.bookSourceGroup, '综合书源', '不写书源 JSON');

    const b2 = store.get(b.id);
    assert.equal(b2.verdict, 'unknown');
    assert.equal(b2.disposition, 'REVIEW');
    assert.equal(b2.last_validated_at, null);
    assert.equal(b2.last_validated_at_ms, null);
    assert.equal(b2.group_name, '综合书源,未通过:搜索目录失效', '旧的自动标签被客户端原因替换');
    assert.equal(b2.result.error_kind, '搜索目录失效');
    assert.deepEqual(b2.result.kuyue_groups, ['搜索目录失效', '发现失效']);
    assert.equal(b2.result.client.group, '综合书源,搜索目录失效,发现失效');
    assert.equal(store.stats().successful, 1);
    assert.equal(store.list({ scope: 'successful' }).length, 1);

    // 旧分组残留客户端历史失效标签：成功时剔除干净，失败时剔除后只留本次原因（书源 JSON 同步清理）
    const c = store.upsert({ source: { ...local('https://c.com', { name: 'C' }), bookSourceGroup: '游戏,待验证,校验超时' }, origin: 'test' });
    const d = store.upsert({ source: { ...local('https://d.com', { name: 'D' }), bookSourceGroup: '漫画,发现失效,搜索失效' }, origin: 'test' });
    assert.equal(c.group_name, '游戏,待验证,校验超时');
    store.applyClientValidation([
      { id: c.id, ok: true, failGroups: [], clientGroup: '游戏,待验证' },
      { id: d.id, ok: false, failGroups: ['发现失效', '搜索失效'], clientGroup: '漫画,发现失效,搜索失效' },
    ], { source: 'client:test.json' });
    const c2 = store.get(c.id);
    assert.equal(c2.group_name, '游戏,待验证', '成功时剔除残留失效标签');
    assert.equal(c2.source.bookSourceGroup, '游戏,待验证', '书源 JSON 同步为干净分组');
    assert.equal(c2.verdict, 'valid');
    const d2 = store.get(d.id);
    assert.equal(d2.group_name, '漫画,未通过:发现失效', '失败时剔除残留标签后只留本次原因');
    assert.equal(d2.source.bookSourceGroup, '漫画');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
