'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCandidates, recommendCandidates, validateCandidate } = require('../src/candidates');

const draft = (url, name = '测试源') => ({
  bookSourceName: name,
  bookSourceUrl: url,
  bookSourceType: 0,
  weight: 0,
  enabled: true,
  searchUrl: `${url}/search?q={{key}}`,
  ruleSearch: { bookList: '@css:ul li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
  ruleBookInfo: { name: 'h1@text' },
  ruleToc: { chapterList: '@css:a[href]' },
  ruleContent: { content: 'id.content@text' },
});

const passCheck = async (source) => ({
  verdict: 'valid', disposition: 'ENABLE', all_four_pass: true,
  stage_matrix: Object.fromEntries(['search', 'discovery', 'info', 'toc', 'content'].map((k) => [k, { status: 'passed' }])),
  evidence: [{ url: source.bookSourceUrl + '/search?q=test' }, { url: source.bookSourceUrl + '/b/1' }],
  duration_ms: 120, checked_at: new Date().toISOString(), sandbox_events: [], log: [],
});

const failCheck = async (source) => ({
  verdict: 'invalid', disposition: 'QUARANTINE', all_four_pass: false,
  error_kind: 'INVALID_URL',
  stage_matrix: { search: { status: 'failed', error_kind: 'INVALID_URL', reason: 'URL 非法' }, discovery: { status: 'not_applicable' } },
  evidence: [], duration_ms: 30, checked_at: new Date().toISOString(), sandbox_events: [], log: [],
});

const extractFn = async ({ url }) => ({
  draft: draft(url, '现场提取草稿'), title: '现场提取草稿',
  notes: ['从 GET 搜索表单提取 searchUrl'], charset: 'utf-8', formMethod: 'GET',
});

test('A/B/C 候选池：精确复用、相似框架、现场提取全部执行并统一校验', async () => {
  const url = 'https://www.faloo.com/';
  const lookup = async (u, opts) => {
    assert.equal(opts.threshold, 0.7);
    return {
      scanned: 682, preselected: 3,
      exact: [{ id: 1, name: '飞卢主站', url, successful: true, disposition: 'ENABLE', protected: true, source: draft(url, '飞卢主站') }],
      similar: [{ id: 2, name: '飞卢wap', url: 'https://wap.faloo.com/', reasons: ['exact_root'], score: 100,
        source: { ...draft('https://wap.faloo.com/', '飞卢wap'), bookSourceUrl: url } }],
    };
  };
  const seen = [];
  const pool = await buildCandidates({
    url, lookup, extractFn,
    checkFn: async (source) => { seen.push(source.bookSourceName); return passCheck(source); },
  });
  assert.deepEqual(pool.candidates.map((c) => c.origin), ['A', 'B', 'C']);
  assert.equal(pool.candidates[0].id, 'A-1');
  assert.equal(pool.candidates[1].library_id, 2);
  assert.equal(pool.candidates[2].source.bookSourceName, '现场提取草稿');
  assert.deepEqual(seen, ['飞卢主站', '飞卢wap', '现场提取草稿']);
  assert.equal(pool.selected, 'A-1');
  assert.match(pool.selected_reason, /同分优先库内复用源/);
  assert.ok(pool.candidates.every((c) => c.check.all_four_pass && c.check.passed_stages === 5));
  assert.equal(pool.candidates[0].check.request_count, 2);
  assert.equal(pool.lookup_meta.scanned, 682);
});

test('库源过期时以现场提取为准；同分仍并列展示', async () => {
  const url = 'https://www.faloo.com/';
  const lookup = async () => ({
    exact: [{ id: 1, name: '过期源', url, source: draft(url, '过期源') }],
    similar: [],
  });
  const pool = await buildCandidates({
    url, lookup, extractFn,
    checkFn: async (source) => (source.bookSourceName === '过期源' ? failCheck(source) : passCheck(source)),
  });
  assert.equal(pool.selected, 'C');
  assert.equal(pool.tied, false);
  assert.equal(pool.candidates[0].check.structural_errors, 1);
});

test('并列择优：同为通过且候选同分时并列展示，不静默随机', () => {
  const a = { id: 'A-1', origin: 'A', check: { all_four_pass: true, passed_stages: 5, structural_errors: 0 } };
  const a2 = { id: 'A-2', origin: 'A', check: { all_four_pass: true, passed_stages: 5, structural_errors: 0 } };
  const c = { id: 'C', origin: 'C', check: { all_four_pass: true, passed_stages: 5, structural_errors: 0 } };
  const r = recommendCandidates([a, a2, c]);
  assert.equal(r.selected, 'A-1');
  assert.deepEqual(r.recommended_ids, ['A-1', 'A-2']);
  assert.equal(r.tied, true);
  assert.match(r.selected_reason, /并列/);
});

test('strategy=extract 只跑现场提取，不查库；超预算候选标记不完整且不参与推荐', async () => {
  let lookupCalls = 0;
  const pool = await buildCandidates({
    url: 'https://site.test/',
    lookup: async () => { lookupCalls++; return { exact: [], similar: [] }; },
    extractFn, checkFn: passCheck, strategy: 'extract',
  });
  assert.equal(lookupCalls, 0);
  assert.deepEqual(pool.candidates.map((c) => c.origin), ['C']);

  const full = await buildCandidates({
    url: 'https://site.test/',
    lookup: async () => ({
      exact: Array.from({ length: 3 }, (_, i) => ({ id: i + 1, name: `源${i}`, url: 'https://site.test/', source: draft('https://site.test/') })),
      similar: [],
    }),
    extractFn, checkFn: passCheck, maxCandidates: 2,
  });
  assert.equal(full.candidates.length, 4);
  assert.equal(full.candidates.filter((c) => c.budget_exceeded).length, 2);
  assert.ok(full.candidates.filter((c) => c.budget_exceeded).every((c) => c.check === null));
  assert.equal(full.selected, 'A-1');
});

test('脏 URL 不进入请求：S0 失败与 checkSource 异常都转为结构化诊断', async () => {
  const bad = draft('https://site.test/');
  bad.searchUrl = 'https://site.test/search?q={{cookie.removeCookie(x)}}';
  const c1 = await validateCandidate({ source: bad }, { checkFn: async () => { throw new Error('不应发起请求'); } });
  assert.equal(c1.verdict, 'invalid');
  assert.equal(c1.disposition, 'QUARANTINE');
  assert.ok(c1.error_kinds.includes('CONTRACT_INVALID'));
  assert.equal(c1.request_count, 0);

  const clean = draft('https://site.test/');
  const c2 = await validateCandidate({ source: clean }, { checkFn: async () => { throw new Error('网络被阻断'); } });
  assert.equal(c2.verdict, 'invalid');
  assert.ok(c2.error_kinds.includes('CHECK_FAILED'));
  assert.equal(c2.all_four_pass, false);
});
