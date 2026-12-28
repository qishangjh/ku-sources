'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPrompt, redactDeep, assertNoPlaintextSecrets, PROMPT_TEMPLATE_VERSION, GOAL_TEMPLATES } = require('../src/prompt');
const { buildMergePrompt, diffSummary } = require('../../db/merge-prompt');

const source = {
  bookSourceName: '测试源',
  bookSourceUrl: 'https://example.com',
  bookSourceType: 0,
  searchUrl: 'https://example.com/s?q={{key}}&token=abc123',
  exploreUrl: 'https://example.com/list/{{page}}',
  ruleSearch: '@css:.book',
};

const result = {
  verdict: 'rule_mismatch',
  disposition: 'REVIEW',
  authoritative: true,
  all_four_pass: false,
  stage_matrix: { search: { status: 'fail', error_kind: 'CSS_TOKEN_MISS', latency_ms: 120, reason: '选择器未命中' } },
  steps: [{ field: 'ruleSearch', status: 'fail', errorKind: 'CSS_TOKEN_MISS', hits: 0, value: '.book' }],
  sandbox_events: [{ phase: 'search', kind: 'NO_NETWORK', reason: '沙箱拦截' }],
  checked_at: '2026-12-28',
  duration_ms: 120,
};

test('AI-01: 敏感键名对字符串值全部脱敏（4 组复现）', () => {
  const cases = [
    { cookie: 'session=abc123456789' },
    { headers: { Cookie: 'a=1; b=2' } },
    { token: 'xyz123' },
    { options: { headers: { 'X-Api-Key': 'abcd1234' } } },
    { authorization: 'Bearer abcdefghijklmnop' },
  ];
  for (const c of cases) {
    assert.equal(JSON.stringify(redactDeep(c)).includes('[REDACTED]'), true, JSON.stringify(c));
    assert.doesNotMatch(JSON.stringify(redactDeep(c)), /session=|a=1; b=2|xyz123|abcd1234|Bearer abcdefghijklmnop/);
  }
});

test('规则内合法 token= 代码不被误伤', () => {
  assert.equal(redactDeep({ searchUrl: 'https://x.com/?token=abcdefgh' }).searchUrl, 'https://x.com/?token=abcdefgh');
  const md = buildPrompt({ source: { ...source, searchUrl: 'https://x.com/?token = match&_token=123e4567-e89b-12d3-a456-426614174000' }, result });
  assert.match(md, /_token=123e4567-e89b-12d3-a456-426614174000/);
});

test('assertNoPlaintextSecrets 阻断 PAT / ghp_ / Bearer / JWT / session= / Cookie:', () => {
  const secrets = [
    'github_pat_' + 'A'.repeat(30),
    'ghp_' + 'B'.repeat(30),
    'Bearer ' + 'C'.repeat(30),
    'eyJ' + 'D'.repeat(20) + '.' + 'E'.repeat(20) + '.' + 'F'.repeat(20),
    'session=' + 'G'.repeat(24),
    'Cookie: sid=' + 'H'.repeat(24),
  ];
  for (const s of secrets) assert.throws(() => assertNoPlaintextSecrets(s, { allowRuleTokens: true }), /脱敏断言失败/);
  assert.equal(assertNoPlaintextSecrets('token = match[1]', { allowRuleTokens: true }), true);
});

test('scope=compact 聚焦失败环节且带最小可复现上下文', () => {
  const richSource = { ...source, bookSourceComment: '备注'.repeat(100), jsLib: 'x'.repeat(600), loginUrl: 'https://example.com/login' };
  const full = buildPrompt({ source: richSource, result, scope: 'full' });
  const compact = buildPrompt({ source: richSource, result, scope: 'compact' });
  assert.match(compact, /失败环节相关规则 JSON/);
  assert.match(compact, /最小可复现上下文/);
  assert.match(compact, /CSS_TOKEN_MISS/);
  assert.ok(compact.length < full.length);
  assert.match(compact, /模板版本 2\.0\.0/);
});

test('结构化 goal 模板与返回契约', () => {
  for (const key of Object.keys(GOAL_TEMPLATES)) {
    const md = buildPrompt({ source, result, scope: 'compact', goal: key });
    assert.match(md, new RegExp(GOAL_TEMPLATES[key].title));
  }
  const md = buildPrompt({ source, result, scope: 'compact', goal: { template: 'fix_rules', text: '只改搜索规则' } });
  assert.match(md, /只改搜索规则/);
  assert.match(md, /返回契约/);
  assert.match(md, /bookSourceUrl/);
  assert.match(md, /估算 ~/);
  assert.equal(PROMPT_TEMPLATE_VERSION, '2.0.0');
});

test('长度预算与显式截断计数', () => {
  const bigResult = {
    ...result,
    steps: Array.from({ length: 30 }, (_, i) => ({ field: 'f' + i, status: 'fail', value: 'x'.repeat(200) })),
    sandbox_events: Array.from({ length: 20 }, (_, i) => ({ phase: 'p' + i, kind: 'K', reason: 'r' })),
  };
  const md = buildPrompt({ source, result: bigResult, scope: 'compact' });
  assert.match(md, /已截断 18 项/);
  assert.ok(!md.includes('f29'));
});

test('合并 prompt 含逐组差异摘要与已校验成功优先标记', () => {
  const groups = [{
    reasons: ['exact_root'],
    draft: { bookSourceName: '草稿', bookSourceUrl: 'https://example.com', searchUrl: 'https://example.com/s?q={{key}}' },
    rows: [
      { id: 1, name: '成功源', url: 'https://example.com', group_name: '小说', disposition: 'ENABLE', verdict: 'valid', last_validated_at_ms: 1, source: { bookSourceName: '成功源', ruleContent: '.text' } },
      { id: 2, name: '失败源', url: 'https://example.com', group_name: '小说', verdict: 'rule_mismatch', last_checked_at: '2026-12-28', source: { bookSourceName: '失败源', ruleContent: '#main' } },
    ],
  }];
  const md = buildMergePrompt(groups);
  assert.match(md, /差异摘要：/);
  assert.match(md, /ruleContent 2 种写法/);
  assert.match(md, /★ 已校验成功，优先保留/);
  assert.match(diffSummary(groups[0]), /仅 2\/3 条具备/);
  assert.match(md, /模板版本 2\.0\.0/);
});

test('prompt 回归快照：7 节结构与隐私提醒保持稳定', () => {
  const md = buildPrompt({ source, result });
  for (let i = 1; i <= 7; i++) assert.match(md, new RegExp(`## ${i}\\.`));
  assert.match(md, /隐私提醒/);
  assert.match(md, /书源问题求助/);
  assert.doesNotMatch(md, /github_pat_/);
});
