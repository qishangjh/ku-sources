'use strict';
/**
 * 搜索阶段探测词与空结果判定回归：
 *  - 对齐客户端：ruleSearch.checkKeyWord 优先作为首个探测词；
 *  - 空结果判定延后到列表解析失败之后，结果页含「没有找到」侧栏文案时不误判为空结果。
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { checkSource } = require('../src/check');

function makeSource(base, extra = {}) {
  const { ruleSearch, ...rest } = extra;
  return {
    bookSourceName: '本地探测词测试',
    bookSourceUrl: base,
    bookSourceType: 0,
    searchUrl: `${base}/s?q={{key}}`,
    ruleBookInfo: { name: 'h1@text' },
    ruleToc: { chapterList: '.chapters a' },
    ruleContent: { content: '.content@html' },
    ...rest,
    ruleSearch: {
      bookList: '.bookbox',
      name: 'h4 a@text',
      bookUrl: 'h4 a@href',
      ...(ruleSearch || {}),
    },
  };
}

const listPage = (withSidebarEmptyHint) => `<!DOCTYPE html><html><head><title>搜索</title></head><body>
${withSidebarEmptyHint ? '<div class="sidebar"><p>没有找到你想要的小说？试试推荐</p></div>' : ''}
<div class="result">
  <div class="bookbox"><h4><a href="/book/1/">测试书</a></h4></div>
  <div class="bookbox"><h4><a href="/book/2/">第二本</a></h4></div>
</div>
</body></html>`;

test('checkKeyWord 优先作为首个搜索探测词', async (t) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/s') {
      seen.push(url.searchParams.get('q'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(url.searchParams.get('q') === '专属校验词' ? listPage(false) : '<html><body>无结果</body></html>');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const result = await checkSource(makeSource(base, { ruleSearch: { checkKeyWord: '专属校验词' } }), { timeoutMs: 8000, allowPrivate: true });
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(seen[0], '专属校验词', '首个探测词应为 checkKeyWord');
});

test('结果页含「没有找到」侧栏文案但列表存在时，不应误判为空结果', async (t) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/s') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(listPage(true));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const result = await checkSource(makeSource(base), { timeoutMs: 8000, allowPrivate: true });
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(result.stage_matrix.search.error_kind, null);
});

test('真正的空结果页仍识别为 EMPTY_SEARCH_RESULT（软失败）', async (t) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/s') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><div class="empty">找不到您要搜索的内容，请重新搜索！</div></body></html>');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const result = await checkSource(makeSource(base), { timeoutMs: 8000, allowPrivate: true });
  assert.equal(result.stage_matrix.search.status, 'failed');
  assert.equal(result.stage_matrix.search.error_kind, 'EMPTY_SEARCH_RESULT');
  assert.equal(result.verdict, 'unknown');
  assert.equal(result.disposition, 'REVIEW');
});
