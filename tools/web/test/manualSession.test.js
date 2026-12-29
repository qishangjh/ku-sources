'use strict';
/** 人工验证会话接口：一次性内存态、origin 隔离、不回显、不写库 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer, createManualSessionStore, MANUAL_SESSION_TTL_MS } = require('../server');
const { LibraryStore } = require('../../db/store');

test('createManualSessionStore 严格校验 origin 与 Cookie 形态，列表不回显 Cookie', () => {
  const s = createManualSessionStore();
  assert.throws(() => s.set({ origin: 'https://a.com/path', cookie: 'cf_clearance=abc123456' }), /origin/);
  assert.throws(() => s.set({ origin: 'ftp://a.com', cookie: 'cf_clearance=abc123456' }), /origin/);
  assert.throws(() => s.set({ origin: 'https://a.com', cookie: 'bad\r\nSet-Cookie: x=1' }), /Cookie/);
  assert.throws(() => s.set({ origin: 'https://a.com', cookie: 'a=1; bad cookie' }), /Cookie/);
  const saved = s.set({ origin: 'https://a.com', cookie: 'cf_clearance=verify123456; __cf_bm=abcdefgh1234', userAgent: 'VerifyUA/1.0' });
  assert.equal(saved.origin, 'https://a.com');
  assert.equal(saved.has_user_agent, true);
  assert.equal(s.get('https://b.com'), null, '严格按 origin 隔离');
  assert.equal(s.get('https://a.com').cookie.includes('cf_clearance=verify123456'), true);
  assert.equal(JSON.stringify(s.list()).includes('verify123456'), false, '列表不得回显 Cookie 值');
  assert.equal(s.userAgentFor('https://a.com'), 'VerifyUA/1.0');
  assert.equal(s.clear('https://a.com'), 1);
  assert.equal(s.clear(), 0);
});

test('createManualSessionStore TTL 到期自动失效', () => {
  const s = createManualSessionStore(20);
  s.set({ origin: 'https://a.com', cookie: 'cf_clearance=verify123456' });
  assert.ok(s.get('https://a.com'));
  return new Promise((resolve) => setTimeout(() => {
    assert.equal(s.get('https://a.com'), null);
    resolve();
  }, 40));
});

test('会话接口与 /api/debug/stage：不回显 Cookie、不写库，附带会话后可通过人工验证', async (t) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    seen.push({ path: u.pathname, headers: req.headers });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/s') {
      if (!String(req.headers.cookie || '').includes('cf_clearance=verify123456')) {
        res.statusCode = 403;
        res.setHeader('Cf-Mitigated', 'challenge');
        return res.end('<html><head><title>Just a moment...</title></head><body>验证中</body></html>');
      }
      return res.end('<html><body><ul class="books"><li><a href="/b/1">验证书</a></li></ul></body></html>');
    }
    if (u.pathname === '/b/1') return res.end('<html><body><h1 class="name">验证书</h1><a href="/toc/1">目录</a></body></html>');
    if (u.pathname === '/toc/1') return res.end('<html><body><ul class="chapters"><li><a href="/c/1">第一章</a></li></ul></body></html>');
    if (u.pathname === '/c/1') return res.end('<html><body><div id="content">正文内容。</div></body></html>');
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const source = {
    bookSourceName: '会话调试源', bookSourceUrl: base, bookSourceType: 0,
    searchUrl: `${base}/s?q={{key}}`,
    ruleSearch: { bookList: '.books li', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: '.name@text', tocUrl: 'a[href*="toc"]@href' },
    ruleToc: { chapterList: '.chapters li a', chapterName: 'text', chapterUrl: 'href' },
    ruleContent: { content: '#content@text' },
  };
  const store = new LibraryStore(':memory:', { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => web.close(r)); store.close?.(); });
  const port = web.address().port;
  const call = (path, body, method) => fetch(`http://127.0.0.1:${port}${path}`, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => r.json());

  const bad = await call('/api/session/manual', { origin: 'https://a.com/x', cookie: 'cf_clearance=verify123456' });
  assert.equal(bad.code, 400);
  const saved = await call('/api/session/manual', {
    origin: base, cookie: 'cf_clearance=verify123456', user_agent: 'ManualVerify/1.0',
  });
  assert.equal(saved.code, 0);
  assert.equal(saved.data.ttl_ms, MANUAL_SESSION_TTL_MS);
  assert.equal(JSON.stringify(saved).includes('verify123456'), false, '保存响应不得回显 Cookie');
  const listed = await call('/api/session/manual');
  assert.equal(listed.data.sessions.length, 1);
  assert.equal(JSON.stringify(listed).includes('verify123456'), false, '列表响应不得回显 Cookie');

  const plain = await call('/api/debug/stage', { source, step_filter: 'search', timeout_ms: 5000 });
  assert.equal(plain.data.stage_matrix.search.error_kind, 'CF_CHALLENGE');
  assert.ok(plain.data.manual_verification_hint, '挑战时给出人工验证提示');
  assert.equal(plain.data.manual_session_used, false);
  assert.equal(JSON.stringify(plain).includes('verify123456'), false);

  const withSession = await call('/api/debug/stage', {
    source, step_filter: 'search', timeout_ms: 5000, use_manual_session: true,
  });
  assert.equal(withSession.data.status, 'valid');
  assert.equal(withSession.data.sample_count, 1);
  assert.equal(withSession.data.manual_session_used, true);
  assert.equal(JSON.stringify(withSession).includes('verify123456'), false, '调试结果不得回显 Cookie');
  const lastSearch = seen.filter((x) => x.path === '/s').at(-1);
  assert.equal(lastSearch.headers.cookie, 'cf_clearance=verify123456');
  assert.equal(lastSearch.headers['user-agent'], 'ManualVerify/1.0');
  assert.equal(store.stats().total, 0, '调试与会话接口绝不写库');

  const cleared = await call('/api/session/manual?origin=' + encodeURIComponent(base), undefined, 'DELETE');
  assert.equal(cleared.data.cleared, 1);
});
