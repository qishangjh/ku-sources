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
  assert.match(await rootResp.text(), /单条模式/);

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
