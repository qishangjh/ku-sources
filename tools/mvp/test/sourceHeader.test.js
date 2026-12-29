'use strict';
/** Phase 2：全局 source.header、同源 Cookie 与 loginUrl 前置登录参与校验请求 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { checkSource } = require('../src/check');

function makeSite(t) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    seen.push({ path: u.pathname, headers: req.headers });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/login') {
      res.setHeader('Set-Cookie', 'sid=legado123; Path=/');
      return res.end('<html><body>login ok</body></html>');
    }
    if (u.pathname === '/s') {
      if (req.headers['x-test-header'] !== 'legado-ok') { res.statusCode = 403; return res.end('forbidden'); }
      if (!String(req.headers.cookie || '').includes('sid=legado123')) return res.end('<html><body>找不到您要搜索的内容</body></html>');
      return res.end('<html><body><ul class="books"><li><a href="/b/1">测试书</a></li></ul></body></html>');
    }
    if (u.pathname === '/b/1') {
      return res.end('<html><body><h1 class="name">测试书</h1><a href="/toc/1">目录</a></body></html>');
    }
    if (u.pathname === '/toc/1') {
      return res.end('<html><body><ul class="chapters"><li><a href="/c/1">第一章</a></li></ul></body></html>');
    }
    if (u.pathname === '/c/1') {
      return res.end('<html><body><div id="content">这里是正文内容。</div></body></html>');
    }
    res.statusCode = 404;
    res.end('not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    t.after(() => new Promise((r) => server.close(r)));
    resolve({ base: `http://127.0.0.1:${server.address().port}`, seen });
  }));
}

function makeSource(base, extra = {}) {
  return {
    bookSourceName: '请求态测试源',
    bookSourceUrl: base,
    bookSourceType: 0,
    searchUrl: `${base}/s?q={{key}}`,
    ruleSearch: { bookList: '.books li', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: '.name@text', tocUrl: 'a[href*="toc"]@href' },
    ruleToc: { chapterList: '.chapters li a', chapterName: 'text', chapterUrl: 'href' },
    ruleContent: { content: '#content@text' },
    ...extra,
  };
}

test('source.header 多行文本与 loginUrl 前置登录共同建立同源请求态', async (t) => {
  const { base, seen } = await makeSite(t);
  const source = makeSource(base, {
    header: 'X-Test-Header: legado-ok\nUser-Agent: LegadoTest/1.0\nHost: evil.example\nContent-Length: 999',
    loginUrl: `${base}/login`,
  });
  const result = await checkSource(source, { timeoutMs: 5000, allowPrivate: true });
  assert.equal(result.stage_matrix.search.status, 'passed', JSON.stringify(result.stage_matrix.search));
  assert.ok(result.log.some((x) => x.phase === 'LOGIN' && x.status === 'passed'), '登录阶段有明确日志');
  const login = seen.find((x) => x.path === '/login');
  const search = seen.find((x) => x.path === '/s');
  assert.ok(login && search);
  assert.equal(login.headers['x-test-header'], 'legado-ok', '全局 header 参与 loginUrl 请求');
  assert.equal(search.headers['x-test-header'], 'legado-ok', '全局 header 参与搜索请求');
  assert.equal(search.headers['user-agent'], 'LegadoTest/1.0');
  assert.equal(search.headers.cookie, 'sid=legado123', 'loginUrl 下发的 Cookie 自动带入同源搜索');
  assert.notEqual(search.headers.host, 'evil.example', '禁止覆盖底层 Host 头');
  assert.equal(search.headers['content-length'], undefined, '禁止覆盖底层 Content-Length 头');
});

test('缺少 header 或 loginUrl 时不会伪造请求态，且日志如实反映', async (t) => {
  const { base } = await makeSite(t);
  const noHeader = await checkSource(makeSource(base, { loginUrl: `${base}/login` }), { timeoutMs: 4000, allowPrivate: true });
  assert.notEqual(noHeader.stage_matrix.search.status, 'passed');
  const noLogin = await checkSource(makeSource(base, { header: 'X-Test-Header: legado-ok' }), { timeoutMs: 4000, allowPrivate: true });
  assert.notEqual(noLogin.stage_matrix.search.status, 'passed');
});

test('source.header 支持 JSON 形态并拒绝带控制字符的头值', async (t) => {
  const { base, seen } = await makeSite(t);
  const jsonHeader = JSON.stringify({ 'X-Test-Header': 'legado-ok', 'Bad-Header': 'a\r\nInjected: 1' });
  const r = await checkSource(makeSource(base, { header: jsonHeader }), { timeoutMs: 4000, allowPrivate: true });
  const search = seen.find((x) => x.path === '/s');
  assert.ok(search, '搜索请求已发出');
  assert.equal(search.headers['x-test-header'], 'legado-ok', 'JSON 形态 header 生效');
  assert.equal(search.headers['bad-header'], undefined, '含控制字符的头值被拒绝');
  assert.notEqual(r.stage_matrix.search.status, 'passed', '未带 loginUrl 时仍没有伪造 Cookie');
});
