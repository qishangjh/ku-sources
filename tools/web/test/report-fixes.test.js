'use strict';
/** 实测「找茬报告」P0/P1 回归：导出、成功口径、详情字段、批量导入、修复预览与窄屏/可访问性 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createServer } = require('../server');
const { LibraryStore, SEED_DB } = require('../../db/store');
const { assertNoPlaintextSecrets } = require('../../mvp/src/prompt');

const PUBLIC = path.join(__dirname, '..', 'public');
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => server.close(resolve));
async function req(port, method, pathname, body) {
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: resp.status, data: await resp.json() };
}

test('凭据断言按形态判定：token= 代码表达式不误伤，字面值/强凭据仍阻断', () => {
  for (const code of [
    'token = cookie.getCookie', 'token = scriptStr.match', 'token = tokenMatch',
    'cookie=java.getCookie', 'password=String', 'token = match[1]',
  ]) {
    assert.equal(assertNoPlaintextSecrets(code), true, code);
  }
  assert.throws(() => assertNoPlaintextSecrets('token=489fecb8-532b-4ad9-b89f-4213768599bf'), /脱敏断言失败/);
  assert.equal(assertNoPlaintextSecrets('token=489fecb8-532b-4ad9-b89f-4213768599bf', { allowRuleTokens: true }), true);
  assert.throws(() => assertNoPlaintextSecrets('github_pat_' + 'A'.repeat(30), { allowRuleTokens: true }), /脱敏断言失败/);
});

test('P0-1/2/3：真实源库导出成功 554 与混合选中、成功口径拆解、详情派生字段', async (t) => {
  const store = new LibraryStore(SEED_DB, { allowSeed: true });
  const web = createServer(store, { logger: () => {} });
  const port = await listen(web);
  t.after(async () => { await close(web); store.close?.(); });

  const all = await req(port, 'GET', '/api/library');
  assert.equal(all.status, 200);
  const s = all.data.stats;
  assert.equal(s.total, 1768);
  assert.equal(s.successful, 554);
  assert.equal(s.successful_local + s.successful_client + s.successful_baseline + s.successful_diagnostic, s.successful);
  assert.equal(s.successful_diagnostic, 54, '54 条复测失败但基线受保护的成功记录不得与本地实测通过混为一谈');
  assert.equal(all.data.items.filter((x) => x.diagnostic).length, 54);

  const exported = await req(port, 'POST', '/api/library/export', { scope: 'successful' });
  assert.equal(exported.status, 200, exported.data.error?.message);
  assert.equal(exported.data.count, 554);
  const mixed = await req(port, 'POST', '/api/library/export', { scope: 'selected', ids: [405, 138] });
  assert.equal(mixed.status, 200, mixed.data.error?.message);
  assert.equal(mixed.data.count, 2);
  const plain = await req(port, 'POST', '/api/library/export', { scope: 'selected', ids: [6] });
  assert.equal(plain.status, 200);
  assert.equal(plain.data.count, 1);

  const detail = await req(port, 'GET', '/api/library/34');
  assert.equal(detail.status, 200);
  const it = detail.data.item;
  assert.equal(it.successful, true);
  assert.equal(it.success_label, '基线成功 · 复测未通过');
  assert.equal(it.diagnostic.baseline_protected, true);
  assert.ok(it.error_label && it.error_label !== '—', '详情抽屉失败类型不再空白');
  assert.equal(it.type_label, '小说');
  assert.ok(it.source && typeof it.source === 'object', '原始行仍完整返回');
  assert.ok(typeof it.log_md === 'string');

  const detail6 = await req(port, 'GET', '/api/library/6');
  assert.equal(detail6.data.item.error_label, '—', '#6 创世中文修复后不再有失败链路');
  assert.equal(detail6.data.item.error_type, null);
  const detail3 = await req(port, 'GET', '/api/library/3');
  assert.equal(detail3.data.item.error_label, '部分链路失败（搜索）');
  assert.equal(detail3.data.item.error_type, 'PARTIAL_CHAIN');
});

test('P1：批量导入数组/文件导出回流 + 客户端标签只读预览', async (t) => {
  const store = new LibraryStore(':memory:', { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const port = await listen(web);
  t.after(async () => { await close(web); store.close?.(); });

  const mk = (i) => ({
    bookSourceName: '批量书源' + i, bookSourceUrl: `https://batch-${i}.example.com`,
    bookSourceType: 0, weight: 0, searchUrl: `https://batch-${i}.example.com/s?q={{key}}`,
    ruleSearch: { bookList: 'li' }, ruleToc: { chapterList: 'a' }, ruleContent: { content: '#c' },
  });
  const batch = await req(port, 'POST', '/api/library/import', { mode: 'source', sources: [mk(1), mk(2), mk(3)] });
  assert.equal(batch.status, 200, batch.data.error?.message);
  assert.equal(batch.data.count, 3);
  assert.equal(batch.data.items.length, 3);

  const exported = await req(port, 'POST', '/api/library/export', { scope: 'selected', ids: batch.data.items.map((x) => x.id) });
  assert.equal(exported.status, 200);
  const reimport = await req(port, 'POST', '/api/library/import', { mode: 'source', sources: exported.data.items });
  assert.equal(reimport.status, 200, reimport.data.error?.message);
  assert.equal(reimport.data.count, 3, '导出的 JSON 数组可原样导回');

  const plan = await req(port, 'POST', '/api/library/merge-client/plan', {
    sources: [{ bookSourceName: '批量书源1', bookSourceUrl: 'https://batch-1.example.com', bookSourceType: 0, bookSourceGroup: '网站失效' }],
  });
  assert.equal(plan.status, 200);
  assert.equal(plan.data.summary.matched, 1);
  assert.equal(plan.data.summary.failed, 1);
  assert.match(plan.data.note, /不自动改写成功基线/);
});

test('P1：修复预览/进度/取消/确认写库与候选级失败环节', async (t) => {
  const HOME_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>测试书站</title></head><body><form action="/s" method="get"><input name="keyword"></form><ul class="book-list"><li><a href="/b/1">书一</a></li></ul></body></html>';
  const SEARCH_HTML = '<table><tbody><tr><td class="idx">1</td><td><a href="/b/1">书一</a></td></tr><tr><td class="idx">2</td><td><a href="/b/2">书二</a></td></tr></tbody></table>';
  const DETAIL_HTML = '<html><head><title>书一</title></head><body><h1 class="book-title">书一</h1><a href="/catalog/1">目录</a><div id="content">正文</div></body></html>';
  const TOC_HTML = '<table><tr itemprop="chapter"><td><a href="/c/1">第一章</a></td></tr></table>';
  const CONTENT_HTML = '<html><body><div id="content">这里是第一章正文内容，用于验证正文规则命中。</div></body></html>';
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const sitePort = await listen(site);
  const store = new LibraryStore(':memory:', { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const port = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close?.(); });

  const base = `http://127.0.0.1:${sitePort}`;
  const imp = await req(port, 'POST', '/api/library/import', { mode: 'source', source: {
    bookSourceName: '我的测试书站', bookSourceUrl: base + '/', bookSourceType: 0,
    bookSourceGroup: '综合书源', enabled: true, weight: 7,
    searchUrl: '', ruleSearch: { bookList: '@css:.wrong-list', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: {}, ruleContent: {},
  } });
  const id = imp.data.item.id;
  store.recordValidation(id, {
    verdict: 'invalid', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN',
    all_four_pass: false, failed_stages: ['search', 'toc', 'content'],
    stage_matrix: {}, checked_at: new Date().toISOString(),
  }, { failGroup: '部分链路失败（搜索、目录、正文）' });
  const beforeHash = store.get(id).source_hash;

  const preview = await req(port, 'POST', '/api/library/repair', { id, apply: false });
  assert.equal(preview.status, 200, preview.data.error?.message);
  assert.equal(preview.data.saved_to_library, false, '默认预览不写库');
  assert.equal(store.get(id).source_hash, beforeHash);
  const st = await req(port, 'GET', '/api/library/repair/status');
  assert.equal(st.data.progress.running, false, '修复结束后状态复位');
  const okCand = preview.data.candidates.find((c) => c.ok);
  assert.ok(okCand, '至少一个候选应通过校验');
  assert.ok(Array.isArray(okCand.failed_stages));
  assert.ok(okCand.replaced.every((x) => x.before !== undefined && x.after !== undefined), '候选应带 diff 明细');

  const applied = await req(port, 'POST', '/api/library/repair/apply', { id });
  assert.equal(applied.status, 200, applied.data.error?.message);
  assert.equal(applied.data.saved_to_library, true);
  assert.equal(store.get(id).verdict, 'valid');
  const appliedAgain = await req(port, 'POST', '/api/library/repair/apply', { id });
  assert.equal(appliedAgain.status, 400, '预览一次性消费，禁止重复写库');

  // 健康源零替换：不得写库或刷新成功时间
  const healthyBefore = store.get(id).last_validated_at;
  const noChange = await req(port, 'POST', '/api/library/repair', { id, apply: false });
  assert.equal(noChange.data.reason, 'NO_CHANGE');
  assert.equal(store.get(id).last_validated_at, healthyBefore);
});

test('P1/P2：窄屏断点、可访问性、favicon、分页与版本文案', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const libJs = fs.readFileSync(path.join(PUBLIC, 'js', 'library.js'), 'utf8');
  const editorJs = fs.readFileSync(path.join(PUBLIC, 'js', 'editor.js'), 'utf8');
  assert.match(css, /@media \(max-width: 720px\)/, '存在真正的窄屏重排断点');
  assert.match(css, /table\.lib thead \{ display: none; \}/, '窄屏表格转卡片');
  assert.match(html, /rel="icon"/, '提供内联 favicon，避免 /favicon.ico 404');
  assert.match(html, /id="menu-toggle"/);
  assert.match(html, /id="page-prev"/);
  assert.doesNotMatch(html, /798 条本地书源/);
  assert.match(html, /aria-label="打开导航侧栏"/);
  assert.match(libJs, /data-label="/);
  assert.match(libJs, /successful_diagnostic/);
  assert.match(editorJs, /history\.pushState/);
  assert.match(editorJs, /NON_VALIDATED_FIELDS/);
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'README.md'), 'utf8');
  assert.doesNotMatch(readme, /187\/187/);
  assert.match(readme, /261\/261/);
});
