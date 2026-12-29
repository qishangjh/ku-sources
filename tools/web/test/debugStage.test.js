'use strict';
/** Phase 3：只读分阶段调试接口 /api/debug/stage（对齐 run_source_tests 契约，不写库） */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const { LibraryStore } = require('../../db/store');

function makeSite(t) {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (p === '/s') return res.end('<html><body><ul class="books"><li><a href="/b/1">调试书</a></li></ul></body></html>');
    if (p === '/empty') return res.end('<html><body>找不到您要搜索的内容</body></html>');
    if (p === '/b/1') return res.end('<html><body><h1 class="name">调试书</h1><a href="/toc/1">目录</a></body></html>');
    if (p === '/toc/1') return res.end('<html><body><ul class="chapters"><li><a href="/c/1">第一章</a></li></ul></body></html>');
    if (p === '/c/1') return res.end('<html><body><div id="content">正文内容。</div></body></html>');
    res.statusCode = 404;
    res.end('not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    t.after(() => new Promise((r) => server.close(r)));
    resolve(`http://127.0.0.1:${server.address().port}`);
  }));
}
function makeSource(base, path = '/s') {
  return {
    bookSourceName: '调试测试源', bookSourceUrl: base, bookSourceType: 0,
    searchUrl: `${base}${path}?q={{key}}`,
    ruleSearch: { bookList: '.books li', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: '.name@text', tocUrl: 'a[href*="toc"]@href' },
    ruleToc: { chapterList: '.chapters li a', chapterName: 'text', chapterUrl: 'href' },
    ruleContent: { content: '#content@text' },
  };
}

test('/api/debug/stage 返回 step_filter/elapsed_ms/sample_count/output_preview 且不写库', async (t) => {
  const base = await makeSite(t);
  const store = new LibraryStore(':memory:', { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => web.close(r)); store.close?.(); });
  const port = web.address().port;
  const call = (body) => fetch(`http://127.0.0.1:${port}/api/debug/stage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => r.json());

  const d = await call({ source: makeSource(base), step_filter: 'search', timeout_ms: 5000 });
  assert.equal(d.code, 0, JSON.stringify(d.error));
  const x = d.data;
  assert.equal(x.saved_to_library, false);
  assert.equal(x.step_filter, 'search');
  assert.equal(x.status, 'valid');
  assert.ok(x.elapsed_ms > 0);
  assert.equal(x.sample_count, 1);
  assert.match(x.output_preview, /命中首条书/);
  assert.deepEqual(Object.keys(x.stage_matrix), ['search']);
  assert.ok(x.log.length > 0 && x.prompt_md.includes('Legado JSON 书源规则速查'));
  assert.equal(store.stats().total, 0, '调试接口绝不写库');

  const empty = await call({ source: makeSource(base, '/empty'), step_filter: 'search', timeout_ms: 5000 });
  assert.equal(empty.data.sample_count, 0, '空结果不得计为命中');
  assert.notEqual(empty.data.stage_matrix.search.status, 'passed');

  const bad = await call({ source: makeSource(base), step_filter: 'nope' });
  assert.equal(bad.code, 400);
});
