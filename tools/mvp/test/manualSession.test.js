'use strict';
/** 人工验证后继续：CF_CHALLENGE 细分、礼貌退避重试与一次性会话 Cookie 注入 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { checkSource, needsManualBrowserVerification } = require('../src/check');
const { isBrowserChallenge } = require('../src/fetch');

function makeSource(base, extra = {}) {
  return {
    bookSourceName: '人工验证测试源', bookSourceUrl: base, bookSourceType: 0,
    searchUrl: `${base}/s?q={{key}}`,
    ruleSearch: { bookList: '.books li', name: 'a@text', bookUrl: 'a@href' },
    ruleBookInfo: { name: '.name@text', tocUrl: 'a[href*="toc"]@href' },
    ruleToc: { chapterList: '.chapters li a', chapterName: 'text', chapterUrl: 'href' },
    ruleContent: { content: '#content@text' },
    ...extra,
  };
}

const BOOK_HTML = '<html><body><ul class="books"><li><a href="/b/1">验证书</a></li></ul></body></html>';

test('isBrowserChallenge 识别 Cloudflare 挑战页，不把普通 403/WAF 页误判为挑战', () => {
  assert.equal(isBrowserChallenge({ headers: { 'cf-mitigated': 'challenge' }, body: '' }), true);
  assert.equal(isBrowserChallenge({ headers: { server: 'cloudflare' }, body: '<title>Just a moment...</title>' }), true);
  assert.equal(isBrowserChallenge({ headers: {}, body: '<title>WAF拦截页面</title>' }), false);
  assert.equal(isBrowserChallenge({ status: 403, headers: {}, body: 'forbidden' }), false);
});

test('CF_CHALLENGE 细分：给出人工验证指引、软失败 REVIEW，且不对挑战页重试', async (t) => {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    res.statusCode = 403;
    res.setHeader('Cf-Mitigated', 'challenge');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<html><head><title>Just a moment...</title></head><body>验证中</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = await checkSource(makeSource(base), { timeoutMs: 4000, allowPrivate: true });
  assert.equal(result.stage_matrix.search.error_kind, 'CF_CHALLENGE');
  assert.match(result.stage_matrix.search.reason, /人机验证/);
  assert.equal(result.disposition, 'REVIEW', '软失败不自动禁用');
  assert.equal(hits.length, 1, '挑战页不重试，避免对站点加压');
});

test('礼貌退避重试：非挑战类 429 仅重试一次后成功', async (t) => {
  let count = 0;
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (p === '/s') {
      count++;
      if (count === 1) { res.statusCode = 429; return res.end('too many requests'); }
      return res.end(BOOK_HTML);
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = await checkSource(makeSource(base), { timeoutMs: 6000, allowPrivate: true });
  assert.equal(count, 2, '429 触发一次退避重试');
  assert.equal(result.stage_matrix.search.status, 'passed');
});

test('人工验证会话：同源 Cookie 与 UA 注入生效且不泄漏到日志/证据/步骤', async (t) => {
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
      return res.end(BOOK_HTML);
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
  const source = makeSource(base);
  const origin = new URL(base).origin;
  const before = await checkSource(source, { timeoutMs: 4000, allowPrivate: true });
  assert.equal(before.stage_matrix.search.error_kind, 'CF_CHALLENGE');

  const after = await checkSource(source, {
    timeoutMs: 5000, allowPrivate: true,
    sessionCookies: new Map([[origin, 'cf_clearance=verify123456']]),
    sessionUserAgent: 'ManualVerify/1.0',
  });
  assert.equal(after.stage_matrix.search.status, 'passed', JSON.stringify(after.stage_matrix.search));
  const search = seen.filter((x) => x.path === '/s').at(-1);
  assert.equal(search.headers.cookie, 'cf_clearance=verify123456');
  assert.equal(search.headers['user-agent'], 'ManualVerify/1.0');
  const serialized = JSON.stringify({ log: after.log, evidence: after.evidence, steps: after.steps, prompt: '' });
  assert.equal(serialized.includes('cf_clearance=verify123456'), false, '会话 Cookie 绝不可出现在日志/证据/步骤');
});

test('needsManualBrowserVerification 识别 Legado startBrowserAwait 语义', () => {
  assert.equal(needsManualBrowserVerification({ loginUrl: 'function login(){ java.startBrowserAwait("https://a.com/login"); }' }), true);
  assert.equal(needsManualBrowserVerification({ loginUrl: 'https://a.com/login' }), false);
  assert.equal(needsManualBrowserVerification(null), false);
});
