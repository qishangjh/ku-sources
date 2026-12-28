'use strict';
/** 单条书源「重抓网页 + 修复」回归 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-repair-'));
process.env.EVIDENCE_STORE = path.join(tmp, 'evidence.json');
const { createServer } = require('../server');
const { LibraryStore } = require('../../db/store');
const { mergeRepairCandidate, stagesFromRow, isBlank, RULE_FIELDS } = require('../repair');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => server.close(resolve));
async function post(port, pathname, body) {
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: resp.status, data: await resp.json() };
}

const HOME_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>测试书站</title></head><body>
  <form action="/s" method="get"><input name="keyword"></form>
  <ul class="book-list"><li><a href="/b/1">书一</a></li></ul>
</body></html>`;
const SEARCH_HTML = `<table><tbody>
  <tr><td class="idx">1</td><td><a href="/b/1">书一</a></td></tr>
  <tr><td class="idx">2</td><td><a href="/b/2">书二</a></td></tr>
</tbody></table>`;
const DETAIL_HTML = `<html><head><title>书一</title></head><body><h1 class="book-title">书一</h1><a href="/catalog/1">目录</a><div id="content">正文</div></body></html>`;
const TOC_HTML = `<table><tr itemprop="chapter"><td><a href="/c/1">第一章</a></td></tr></table>`;
const CONTENT_HTML = `<html><body><div id="content">这里是第一章正文内容，用于验证正文规则命中。</div></body></html>`;

test('mergeRepairCandidate 保留身份与元信息，仅按空缺/失败环节补规则', () => {
  const original = {
    bookSourceName: '我的书站', bookSourceUrl: 'https://example.com', bookSourceType: 0,
    bookSourceGroup: '综合书源', enabled: true, weight: 7,
    searchUrl: '', ruleSearch: {}, ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a@href' },
    ruleToc: {}, ruleContent: { content: 'id.content@text' },
  };
  const draft = {
    bookSourceName: '自动提取标题', bookSourceUrl: 'https://example.com/new',
    searchUrl: 'https://example.com/s?q={{key}}',
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'h1@text' },
    ruleToc: { chapterList: '@css:a[href]' },
    ruleContent: { content: 'div.wrong@text' },
  };
  const { candidate, replaced } = mergeRepairCandidate(original, draft, { notes: ['重抓成功'] }, new Set(['search', 'toc']));
  assert.equal(candidate.bookSourceName, '我的书站');
  assert.equal(candidate.bookSourceUrl, 'https://example.com');
  assert.equal(candidate.weight, 7);
  assert.equal(candidate.searchUrl, draft.searchUrl);
  assert.deepEqual(candidate.ruleSearch, draft.ruleSearch);
  assert.deepEqual(candidate.ruleToc, draft.ruleToc);
  assert.equal(candidate.ruleBookInfo.name, 'tag.title@text', '未失败的详情规则不应被覆盖');
  assert.equal(candidate.ruleContent.content, 'id.content@text', '未失败的正文规则不应被覆盖');
  assert.deepEqual(replaced.map((x) => x.field), ['searchUrl', 'ruleSearch', 'ruleToc']);
  assert.match(candidate.bookSourceComment, /\[自动修复 /);
  assert.equal(isBlank({ a: '', b: {} }), true);
  assert.equal(RULE_FIELDS.length, 7);
});

test('stagesFromRow 从报告与中文失败标签推断受损环节', () => {
  assert.deepEqual([...stagesFromRow({ result: { failed_stages: ['search', 'toc'] }, group_name: '综合书源' })].sort(), ['search', 'toc']);
  assert.ok(stagesFromRow({ result: {}, error_label: '部分链路失败（发现、正文）' }).has('discovery'));
  assert.ok(stagesFromRow({ result: {}, group_name: '综合书源,未通过:目录失效' }).has('toc'));
});

test('POST /api/library/repair 重抓网页成功时补规则、校验通过并写库，保留身份与清失败标签', async (t) => {
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const sitePort = await listen(site);
  const dbPath = path.join(tmp, 'repair-ok.sqlite');
  const store = new LibraryStore(dbPath, { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close?.(); });

  const base = `http://127.0.0.1:${sitePort}`;
  const broken = {
    bookSourceName: '我的测试书站', bookSourceUrl: base + '/', bookSourceType: 0,
    bookSourceGroup: '综合书源', enabled: true, weight: 7,
    searchUrl: '', ruleSearch: { bookList: '@css:.wrong-list', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: {}, ruleContent: {},
  };
  const imp = await post(webPort, '/api/library/import', { mode: 'source', source: broken });
  assert.equal(imp.status, 200);
  const id = imp.data.data.item.id;
  store.recordValidation(id, {
    verdict: 'invalid', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN',
    all_four_pass: false, failed_stages: ['search', 'toc', 'content'],
    stage_matrix: {}, checked_at: new Date().toISOString(),
  }, { failGroup: '部分链路失败（搜索、目录、正文）' });
  assert.match(store.get(id).group_name, /未通过:/);

  const repaired = await post(webPort, '/api/library/repair', { id });
  assert.equal(repaired.status, 200);
  const d = repaired.data;
  assert.equal(d.ok, true, d.message);
  assert.equal(d.site_reachable, true);
  assert.equal(d.saved_to_library, true);
  assert.ok(d.replaced.some((x) => x.field === 'searchUrl'));
  assert.ok(d.replaced.some((x) => x.field === 'ruleToc'));
  assert.equal(d.candidates.length, 2, '保守候选未通过时应继续尝试重抓候选');
  assert.equal(d.candidates[0].key, 'conservative');
  assert.equal(d.candidates[0].ok, false);
  assert.equal(d.candidates[1].key, 'refresh');
  assert.equal(d.candidates[1].ok, true);
  assert.equal(d.chosen_strategy, 'refresh');
  const row = store.get(id);
  assert.equal(row.source.bookSourceName, '我的测试书站', '修复不得改掉原名称');
  assert.equal(row.source.weight, 7);
  assert.equal(row.verdict, 'valid');
  assert.equal(row.all_four_pass, true);
  assert.doesNotMatch(row.group_name, /未通过:/);
});

test('POST /api/library/repair 保守候选通过时优先采用，不再校验重抓候选', async (t) => {
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const sitePort = await listen(site);
  const dbPath = path.join(tmp, 'repair-conservative.sqlite');
  const store = new LibraryStore(dbPath, { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close?.(); });

  const base = `http://127.0.0.1:${sitePort}`;
  const nearlyOk = {
    bookSourceName: '保守书站', bookSourceUrl: base + '/', bookSourceType: 0,
    bookSourceGroup: '综合书源', enabled: true,
    searchUrl: `${base}/s?keyword={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: {},
    ruleContent: { content: 'id.content@text' },
  };
  const imp = await post(webPort, '/api/library/import', { mode: 'source', source: nearlyOk });
  const id = imp.data.data.item.id;
  store.recordValidation(id, {
    verdict: 'invalid', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN',
    all_four_pass: false, failed_stages: ['toc'], stage_matrix: {}, checked_at: new Date().toISOString(),
  }, { failGroup: '部分链路失败（目录）' });

  const repaired = await post(webPort, '/api/library/repair', { id });
  assert.equal(repaired.status, 200);
  const d = repaired.data;
  assert.equal(d.ok, true, d.message);
  assert.equal(d.chosen_strategy, 'conservative');
  assert.equal(d.candidates.length, 1, '保守候选通过即停止，不再校验重抓候选');
  assert.equal(d.candidates[0].chosen, true);
  assert.deepEqual(d.replaced.map((x) => x.field), ['ruleToc']);
  assert.equal(store.get(id).verdict, 'valid');
});

test('POST /api/library/repair 站点不可达时如实返回且不写库', async (t) => {
  const dbPath = path.join(tmp, 'repair-fail.sqlite');
  const store = new LibraryStore(dbPath, { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const webPort = await listen(web);
  t.after(async () => { await close(web); store.close?.(); });

  const imp = await post(webPort, '/api/library/import', { mode: 'source', source: {
    bookSourceName: '不可达站点', bookSourceUrl: 'http://127.0.0.1:1/', bookSourceType: 0,
  } });
  const id = imp.data.data.item.id;
  const before = store.get(id).source_hash;
  const repaired = await post(webPort, '/api/library/repair', { id });
  assert.equal(repaired.status, 200);
  assert.equal(repaired.data.ok, false);
  assert.equal(repaired.data.site_reachable, false);
  assert.equal(repaired.data.reason, 'FETCH_FAILED');
  assert.equal(repaired.data.saved_to_library, false);
  assert.equal(store.get(id).source_hash, before, '抓取失败不得改动书源');
});
