'use strict';
/**
 * 离线真实语料回归集：样本抽自 sources/full-670-normalized.json（656 条），
 * 覆盖 6 类场景（CSS 声明式 / JSONPath / @js: 与 <js> / jsLib / 多阶段变量 / 请求头选项）。
 * 所有请求均在本地 mock 数据上完成，绝不访问真实外网站点。
 */
process.env.KU_ALLOW_PRIVATE = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { evaluateRule, selectElements, extractJs, extractInlineJs } = require('../src/rules');
const { evalSimpleJsonPath, looksLikeJsonPathRule } = require('../src/jsonPath');
const { runJsAsync } = require('../src/jsSandbox');
const { parseSearchUrl } = require('../src/check');

const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/corpus/cases.json'), 'utf-8'));
const CATEGORY_LABELS = {
  css: '纯 CSS 声明式', jsonpath: 'JSONPath 接口', js: '@js: / <js> 脚本',
  jslib: 'jsLib 公共库', vars: '多阶段 java.put/get', headers: '请求头/选项规则',
};

function asText(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** 将真实规则拆为「声明式前缀 + 脚本体」，模拟 check.js 对规则的真实求值顺序。 */
function splitRule(expr) {
  const s = String(expr || '').trim();
  const m = s.match(/@js:/i);
  if (m) return { prefix: s.slice(0, m.index).trim(), code: extractInlineJs(s) || s.slice(m.index + 4).trim() };
  const block = s.match(/<js>([\s\S]*?)<\/js>/i);
  if (block) return { prefix: s.slice(0, block.index).trim(), code: block[1].trim() };
  return { prefix: '', code: s };
}

// 离线本地 mock HTTP 服务：仅供含 mock_routes 的用例做 java.ajaxAll 等受控网络链路回归
const MOCK_ROUTES = {};
for (const c of CASES) {
  for (const [p, body] of Object.entries(c.mock_routes || {})) MOCK_ROUTES[p] = body;
}
let mockBase = '';
let mockServer = null;
test.before(async () => {
  if (!Object.keys(MOCK_ROUTES).length) return;
  mockServer = http.createServer((req, res) => {
    const key = (req.url || '').split('?')[0];
    const body = MOCK_ROUTES[key];
    res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body === undefined ? 'NOT FOUND' : body);
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  mockBase = 'http://127.0.0.1:' + mockServer.address().port;
});

const fillMock = (v) => {
  if (typeof v === 'string') return v.split('{{MOCK_BASE}}').join(mockBase);
  if (Array.isArray(v)) return v.map(fillMock);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fillMock(x)]));
  return v;
};
const results = [];
for (const c of CASES) {
  test(`corpus[${c.category}] ${c.id} · ${c.sample}`, async () => {
    let value = '';
    let ok = true;
    let errorKind = null;
    let lastEvents = [];
    const sharedVars = {};
    try {
      if (c.mode === 'twostep') {
        const sel = selectElements(c.list_expr, c.html, 'http://x/');
        assert.ok(sel.hits > 0, 'bookList 未命中');
        const rowHtml = sel.$.html(sel.elements.eq(0));
        value = asText(evaluateRule(c.expr, rowHtml, 'http://x/').value);
      } else if (c.mode === 'evaluate') {
        value = asText(evaluateRule(c.expr, c.html, 'http://x/').value);
      } else if (c.mode === 'jsonpath') {
        const r = evalSimpleJsonPath(JSON.parse(c.html), c.expr);
        assert.equal(r.ok, true, `JSONPath 解析失败: ${c.expr}`);
        value = Array.isArray(r.value) ? r.value.map(asText).join('\n') : asText(r.value);
      } else if (c.mode === 'parse') {
        const p = parseSearchUrl(c.url, 'http://x/');
        assert.equal(p.error, undefined, p.error);
        if (c.expect_option === 'headers') {
          assert.ok(p.options && p.options.headers, '应解析出请求头选项');
          value = JSON.stringify(p.options.headers);
        }
        if (c.expect_inline) {
          assert.ok(p.inlineScript || p.script, '应解析出内联脚本');
          value += (value ? '|' : '') + String(p.inlineScript || p.script).slice(0, 40);
        }
      } else if (c.mode === 'runjs') {
        const { prefix, code } = splitRule(c.code);
        let resultInput = c.result_input !== undefined ? c.result_input : (c.html || '');
        if (prefix && looksLikeJsonPathRule(prefix)) {
          const jr = evalSimpleJsonPath(JSON.parse(c.html), prefix);
          resultInput = Array.isArray(jr.value) ? jr.value.map(asText).join(',') : asText(jr.value);
        } else if (prefix) {
          const pr = evaluateRule(prefix, c.html, 'http://x/');
          resultInput = asText(pr.value);
        }
        const useMock = Boolean(c.mock_routes);
        const r = await runJsAsync(fillMock(code || c.code), {
          scriptProbe: true, html: fillMock(c.html || ''), baseUrl: useMock ? mockBase : 'http://x/',
          result: fillMock(resultInput), jsLib: c.source.jsLib, vars: fillMock(c.vars || {}),
          sharedVars, timeoutMs: 4000, allowPrivate: useMock,
        });
        ok = r.ok;
        errorKind = r.errorKind;
        lastEvents = r.events || [];
        value = asText(r.value);
        if (ok && c.capture_var) {
          assert.ok(sharedVars[c.capture_var] !== undefined, `应捕获变量 ${c.capture_var}`);
        }
      }
    } catch (e) {
      ok = false;
      errorKind = 'RUNNER_EXCEPTION';
      value = String(e.message || e).slice(0, 160);
    }
    if (c.expect_error_kind) {
      assert.equal(ok, false, `预期结构化诊断 ${c.expect_error_kind}`);
      assert.equal(errorKind, c.expect_error_kind);
      results.push({ id: c.id, category: c.category, passed: true, knownIssue: c.expect_error_kind });
      return;
    }
    assert.equal(ok, true, `${c.id}: ${errorKind} ${value} | events=${JSON.stringify(lastEvents).slice(0, 400)}`);
    if (c.expect !== undefined) assert.equal(value, c.expect, c.id);
    if (c.expect_contains !== undefined) assert.ok(value.includes(c.expect_contains), `${c.id}: ${value.slice(0, 160)}`);
    results.push({ id: c.id, category: c.category, passed: true, knownIssue: null });
  });
}

test('JSONPath 列表规则支持 || 备选路径（Legado 语义）', () => {
  const expr = '$.data.result||$.data.data';
  const rank = evalSimpleJsonPath({ data: { result: [{ book_name: '榜单书' }] } }, expr);
  assert.equal(rank.ok, true);
  assert.equal(rank.value[0].book_name, '榜单书');
  const category = evalSimpleJsonPath({ data: { data: [{ book_name: '分类书' }] } }, expr);
  assert.equal(category.ok, true);
  assert.equal(category.value[0].book_name, '分类书');
  const emptyFirst = evalSimpleJsonPath({ data: { result: [], data: [{ book_name: '回退书' }] } }, expr);
  assert.equal(emptyFirst.ok, true);
  assert.equal(emptyFirst.value[0].book_name, '回退书');
  const none = evalSimpleJsonPath({ data: {} }, expr);
  assert.equal(none.ok, false);
});

test.after(async () => {
  if (mockServer) await new Promise((r) => mockServer.close(r));
  if (process.env.CORPUS_REPORT) {
    fs.writeFileSync(process.env.CORPUS_REPORT, JSON.stringify({
      total: CASES.length,
      categories: Object.fromEntries(Object.keys(CATEGORY_LABELS).map((k) => [k, CASES.filter((c) => c.category === k).length])),
      results,
    }, null, 2) + '\n', 'utf-8');
  }
});
