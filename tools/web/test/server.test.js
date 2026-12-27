'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-web-'));
process.env.EVIDENCE_STORE = path.join(tmp, 'evidence.json');
const { createServer } = require('../server');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function close(server) {
  return new Promise((resolve) => server.close(resolve));
}
async function post(port, pathname, body) {
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: resp.status, data: await resp.json() };
}

const HOME_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>测试书站</title></head><body>
  <form action="/s" method="get"><input name="keyword"></form>
  <ul class="book-list"><li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li></ul>
</body></html>`;
const SEARCH_HTML = `<table><tbody>
  <tr><td class="idx">1</td><td><a href="/b/1">书一</a></td></tr>
  <tr><td class="idx">2</td><td><a href="/b/2">书二</a></td></tr>
</tbody></table>`;
const DETAIL_HTML = `<html><head><title>书一</title></head><body><h1 class="book-title">书一</h1><a href="/catalog/1">目录</a><div id="content">正文</div></body></html>`;
const TOC_HTML = `<table><tr itemprop="chapter"><td><a href="/c/1">第一章</a></td></tr><tr itemprop="chapter"><td><a href="/c/2">第二章</a></td></tr></table>`;
const CONTENT_HTML = `<html><body><div id="content">这里是第一章正文内容，用于验证正文规则命中。</div></body></html>`;

test('3 步向导端到端：提取 → 校验 → prompt → 证据登记（全本地 mock，无外网）', async (t) => {
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const web = createServer();
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); fs.rmSync(tmp, { recursive: true, force: true }); });

  const rootResp = await fetch(`http://127.0.0.1:${webPort}/`);
  assert.equal(rootResp.status, 200);
  assert.match(await rootResp.text(), /源库管理/);

  const base = `http://127.0.0.1:${sitePort}`;
  const extracted = await post(webPort, '/api/extract', { mode: 'url', url: base + '/' });
  assert.equal(extracted.status, 200);
  assert.equal(extracted.data.code, 0);
  assert.ok(extracted.data.notes.some((n) => n.includes('搜索表单')));
  const draft = extracted.data.source;
  // 将列表规则对齐本地 mock 结构（模拟用户在步骤 2 编辑草稿）
  draft.searchUrl = `${base}/s?keyword={{key}}`;
  draft.ruleSearch = { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' };
  draft.ruleBookInfo = { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' };
  draft.ruleToc = { chapterList: '@css:a[href]' };
  draft.ruleContent = { content: 'id.content@text' };

  const validated = await post(webPort, '/api/validate', { source: draft, extractNotes: extracted.data.notes });
  assert.equal(validated.status, 200);
  assert.equal(validated.data.result.all_four_pass, true);
  assert.equal(validated.data.result.disposition, 'ENABLE');
  assert.match(validated.data.logMd, /五列矩阵/);
  assert.match(validated.data.prompt, /书源问题求助/);
  assert.doesNotMatch(validated.data.prompt, /github_pat_/);

  const rulesOnly = await post(webPort, '/api/prompt', { source: draft, result: validated.data.result, scope: 'rules_only', goal: '检查规则' });
  assert.ok(rulesOnly.data.prompt.length < validated.data.prompt.length);
  assert.match(rulesOnly.data.prompt, /检查规则/);

  const multi = await post(webPort, '/api/extract', { mode: 'source', source: [draft, draft] });
  assert.equal(multi.status, 400);
  assert.match(multi.data.message, /一次只支持单条/);

  const ev = await post(webPort, '/api/evidence', { source: draft, result: 'pass', notes: '客户端实测通过', confirmed_by: 'Qi' });
  assert.equal(ev.status, 200);
  assert.ok(fs.existsSync(process.env.EVIDENCE_STORE));
  const store = JSON.parse(fs.readFileSync(process.env.EVIDENCE_STORE, 'utf-8'));
  assert.equal(store.records.length, 1);
  assert.equal(store.records[0].result, 'pass');
});

test('源库 API：抓取入库不导出、多选导出、校验成功记录时间点、三天筛选', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-webdb-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const web = createServer(store);
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${webPort}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
    return { status: r.status, data: await r.json() };
  };

  const imported = await post('/api/library/import', { mode: 'url', url: `http://127.0.0.1:${sitePort}/?from=home` });
  assert.equal(imported.status, 200);
  assert.equal(imported.data.item.last_validated_at, null);
  assert.equal(imported.data.stats.total, 1);
  assert.equal(imported.data.stats.due_not_successful_within_days, 1);

  const mockBase = `http://127.0.0.1:${sitePort}`;
  const raw = await post('/api/library/import', {
    mode: 'source',
    source: {
      bookSourceName: '本地可用源', bookSourceUrl: mockBase + '/', bookSourceType: 0,
      searchUrl: `${mockBase}/s?keyword={{key}}`,
      ruleSearch: { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
      ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
      ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
    },
  });
  assert.equal(raw.status, 200);
  assert.equal(raw.data.stats.total, 2);

  // 选中导出 2 条
  const ids = [imported.data.item.id, raw.data.item.id];
  const exported = await post('/api/library/export', { scope: 'selected', ids });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.count, 2);

  // 校验选中（本地 mock 站点四端全通）
  const validated = await post('/api/library/validate', { scope: 'selected', ids: [raw.data.item.id], workers: 2 });
  assert.equal(validated.status, 200);
  assert.equal(validated.data.workers, 2);
  assert.equal(validated.data.successful, 1);
  const okItem = validated.data.results[0];
  assert.equal(okItem.disposition, 'ENABLE');
  assert.ok(okItem.last_validated_at);
  assert.equal(store.stats().due_not_successful_within_days, 1);

  const expSuccess = await post('/api/library/export', { scope: 'successful' });
  assert.equal(expSuccess.data.count, 1);
  assert.equal(expSuccess.data.items[0].bookSourceName, okItem.name);

  // 天数筛选 3/7/30、分组修改、未成功显示失败类型
  const days7 = await getWeb(webPort, '/api/library?days=7');
  assert.equal(days7.data.stats.days, 7);
  const days30 = await getWeb(webPort, '/api/library?days=30');
  assert.equal(days30.data.stats.days, 30);
  const grouped = await post('/api/library/group', { id: okItem.id, group: '综合小说,综合书源' });
  assert.equal(grouped.status, 200);
  assert.equal(grouped.data.item.group_name, '综合小说,综合书源');
  assert.ok(grouped.data.item.last_validated_at);
  const badItem = days7.data.items.find((x) => x.id !== okItem.id);
  assert.equal(badItem.successful, false);
  assert.equal(badItem.error_type, 'UNVALIDATED');
  assert.equal(badItem.error_label, '未校验');
  assert.equal(okItem.type_label, '小说');

  // 查重接口与停止校验接口
  const dedupe = await post('/api/library/dedupe', { threshold: 0.86 });
  assert.equal(dedupe.status, 200);
  assert.ok(Array.isArray(dedupe.data.groups));
  assert.equal(dedupe.data.summary.total_groups >= 0, true);
  const stopIdle = await post('/api/library/validate/stop', {});
  assert.equal(stopIdle.status, 200);
  assert.equal(stopIdle.data.stopped, false);
});

function getWeb(port, pathname) {
  return fetch(`http://127.0.0.1:${port}${pathname}`).then(async (r) => ({ status: r.status, data: await r.json() }));
}

test('停止校验：中断在途请求并保留已完成结果', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-stop-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const slow = http.createServer((_req, res) => {
    setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(HOME_HTML); }, 1500);
  });
  const web = createServer(store);
  await Promise.all([new Promise((r) => slow.listen(0, '127.0.0.1', r)), new Promise((r) => web.listen(0, '127.0.0.1', r))]);
  t.after(async () => {
    await Promise.all([new Promise((r) => web.close(r)), new Promise((r) => slow.close(r))]);
    store.close(); fs.rmSync(tmpDb, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${web.address().port}`;
  const post = async (p, b) => (await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) })).json();
  const src = {
    bookSourceName: '慢站点', bookSourceUrl: `http://127.0.0.1:${slow.address().port}/`, bookSourceType: 0,
    searchUrl: `http://127.0.0.1:${slow.address().port}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
  for (let i = 0; i < 3; i++) {
    store.upsert({ source: { ...src, bookSourceUrl: src.bookSourceUrl + `?n=${i}` }, origin: 'test' });
  }
  const task = post('/api/library/validate', { scope: 'all', workers: 3, timeoutMs: 10000 });
  await new Promise((r) => setTimeout(r, 150));
  const stopped = await post('/api/library/validate/stop', {});
  assert.equal(stopped.stopped, true);
  const done = await task;
  assert.equal(done.stopped, true);
  assert.ok(done.completed < done.total, '停止后不应完成全部任务');
});
