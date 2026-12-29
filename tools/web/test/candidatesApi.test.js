'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-candapi-'));
const { createServer } = require('../server');
const { LibraryStore } = require('../../db/store');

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

function sourceFor(base) {
  return {
    bookSourceName: '本地复用源', bookSourceUrl: base, bookSourceType: 0, weight: 0, enabled: true,
    searchUrl: `${base}/s?keyword={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
}

test('POST /api/extract 返回 A/B/C 候选与推荐，/api/extract/retry 单条重跑且不写库', async (t) => {
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const map = {
      '/': '<html><head><title>测试书站</title></head><body><form action="/s" method="get"><input name="keyword"></form><ul class="book-list"><li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li></ul></body></html>',
      '/s': '<table><tbody><tr><td><a href="/b/1">书一</a></td></tr></tbody></table>',
      '/b/1': '<html><body><h1 class="book-title">书一</h1><a href="/catalog/1">目录</a><div id="content">正文</div></body></html>',
      '/catalog/1': '<tr itemprop="chapter"><td><a href="/c/1">第一章</a></td></tr>',
      '/c/1': '<div id="content">这里是第一章正文内容，用于验证正文规则命中。</div>',
    };
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(map[p] || '');
  });
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  const web = createServer(store);
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

  const base = `http://127.0.0.1:${sitePort}`;
  const seeded = store.upsert({ source: sourceFor(base), origin: 'upload' });
  store.recordValidation(seeded.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
  const before = store.stats().total;

  const extracted = await post(webPort, '/api/extract', { mode: 'url', url: base + '/', timeoutMs: 3000 });
  assert.equal(extracted.status, 200);
  const data = extracted.data;
  assert.equal(data.code, 0);
  assert.ok(Array.isArray(data.candidates) && data.candidates.length >= 2);
  assert.ok(data.candidates.some((c) => c.origin === 'A' && c.library_id === seeded.id));
  assert.ok(data.candidates.some((c) => c.origin === 'C'));
  assert.equal(data.selected, 'A-1');
  assert.ok(data.selected_reason.includes('库内复用'));
  assert.ok(data.source && data.s0);
  assert.ok(data.candidates.every((c) => c.check && typeof c.check.passed_stages === 'number'));
  assert.equal(store.stats().total, before, '提取与统一校验不得写库');

  const retryC = await post(webPort, '/api/extract/retry', { origin: 'C', candidate_id: 'C', url: base + '/', timeoutMs: 3000 });
  assert.equal(retryC.status, 200);
  assert.equal(retryC.data.candidate.origin, 'C');
  assert.ok(retryC.data.candidate.check && typeof retryC.data.candidate.check.passed_stages === 'number');

  const retryA = await post(webPort, '/api/extract/retry', { origin: 'A', candidate_id: 'A-1', url: base + '/', timeoutMs: 3000 });
  assert.equal(retryA.status, 200);
  assert.equal(retryA.data.candidate.library_id, seeded.id);
  assert.ok(retryA.data.candidate.check);
  assert.equal(store.stats().total, before);
});
