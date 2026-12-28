'use strict';
process.env.KU_ALLOW_PRIVATE = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { runJs, runJsAsync, makeSyncHttp, TEST_COMPAT_SYNC_HTTP } = require('../src/jsSandbox');
const { checkSource, expandPageBrackets } = require('../src/check');

function baseDraft(overrides = {}) {
  return {
    bookSourceName: '测试源',
    bookSourceUrl: 'https://example.com',
    bookSourceType: 0,
    searchUrl: 'https://example.com/search?q={{key}}',
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text' },
    ruleToc: { chapterList: '@css:a[href]' },
    ruleContent: { content: 'id.content@text' },
    ...overrides,
  };
}

test('默认只读沙箱仍拒绝联网脚本', () => {
  const r = runJs('java.ajax("https://site.test/api")', { html: '', baseUrl: 'https://site.test/' });
  assert.equal(r.ok, false);
  assert.equal(r.errorKind, 'JS_SANDBOX_NETWORK_BLOCKED');
});

test('脚本实测支持 java.ajax / java.getString / org.jsoup / java.put-get 与输出变量', () => {
  const calls = [];
  const syncHttp = (opts) => {
    calls.push(opts);
    if (opts.url.includes('/api')) return { ok: true, status: 200, body: '{"sayBody":"作者的话","content":"正文内容"}', url: opts.url };
    return { ok: true, status: 200, body: '<ul class="list"><li><a href="/b/1">书一</a></li></ul>', url: opts.url };
  };
  const r = runJs(`
    let html = java.ajax("https://site.test/api");
    let body = java.getString("$.content");
    let links = org.jsoup.Jsoup.parse(java.ajax("https://site.test/list")).select(".list a");
    java.put("myvar", body);
    result = body + "|" + links[0].text() + "|" + java.get("myvar");
  `, { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, html: '', baseUrl: 'https://site.test/' });
  assert.equal(r.ok, true, r.events.map((e) => e.reason).join('; '));
  assert.equal(r.value, '正文内容|书一|正文内容');
  assert.equal(calls.length, 2);
  assert.ok(r.events.some((e) => e.kind === 'script_probe'));
});

test('脚本实测捕获语义输出变量 tocurl / Content，不受临时变量干扰', () => {
  const syncHttp = () => ({ ok: true, status: 200, body: '{}' });
  const toc = runJs('let url = "https://site.test/tmp"; tocurl = "https://site.test/catalog/1";',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, baseUrl: 'https://site.test/', outputHints: ['result', 'tocurl'] });
  assert.equal(toc.ok, true);
  assert.equal(toc.value, 'https://site.test/catalog/1');
  const content = runJs('let tmp = "x"; Content = "第一章正文";',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, baseUrl: 'https://site.test/', outputHints: ['result', 'Content'] });
  assert.equal(content.ok, true);
  assert.equal(content.value, '第一章正文');
});

test('脚本实测支持脚本末行表达式作为返回值，并可跨调用共享 java.put/get 状态', () => {
  const sharedVars = Object.create(null);
  const syncHttp = () => ({ ok: true, status: 200, body: '{}' });
  const a = runJs('java.put("token", "abc"); result = "ok";',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, sharedVars, baseUrl: 'https://site.test/' });
  assert.equal(a.ok, true);
  assert.equal(a.value, 'ok');
  const b = runJs('sort = []; sort.push(java.get("token")); JSON.stringify(sort)',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, sharedVars, baseUrl: 'https://site.test/' });
  assert.equal(b.ok, true, b.events.map((e) => e.reason).join('; '));
  assert.equal(b.value, '["abc"]');
});

test('脚本实测限制请求次数并软失败，不误报规则失效', () => {
  const syncHttp = () => ({ ok: true, status: 200, body: '{}' });
  const r = runJs('for (let i = 0; i < 10; i++) java.ajax("https://site.test/api/" + i); result = "done";',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, maxRequests: 2, baseUrl: 'https://site.test/' });
  assert.equal(r.ok, false);
  assert.equal(r.errorKind, 'JS_PROBE_REQUEST_LIMIT');
});

test('同步 HTTP worker 默认拒绝私网地址，allowPrivate 时可按同步语义请求本机', async (t) => {
  // execFileSync 会阻塞当前进程事件循环，故本机 server 必须在独立进程中，避免自锁
  const { spawn } = require('node:child_process');
  const serverProc = spawn(process.execPath, ['-e', `
    const http = require('node:http');
    const s = http.createServer((req, res) => res.end('pong:' + decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('q') || '')));
    s.listen(0, '127.0.0.1', () => console.log('PORT=' + s.address().port));
  `], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => serverProc.kill());
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    serverProc.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/PORT=(\d+)/);
      if (m) resolve(Number(m[1]));
    });
    serverProc.on('error', reject);
  });
  const base = `http://127.0.0.1:${port}`;
  const sync = makeSyncHttp();
  const denied = sync({ url: base + '/?q=我的', allowPrivate: false });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /私网/);
  const ok = sync({ url: base + '/?q=我的', allowPrivate: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.body, 'pong:我的');
});

test('checkSource 开启脚本实测后代跑脚本型 searchUrl 并沿用首选探测词', async (t) => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (u.pathname === '/token') return res.end(JSON.stringify({ token: 't1' }));
    const kw = decodeURIComponent(u.searchParams.get('q') || '');
    res.end(JSON.stringify({ data: [{ name: '书·' + kw, url: '/b/1' }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const src = baseDraft({
    bookSourceUrl: base,
    searchUrl: '<js>let t = JSON.parse(java.ajax(baseUrl + "/token")).token; result = baseUrl + "/api?q={{key}}&t=" + t;</js>',
    ruleSearch: { bookList: 'data', name: 'name', bookUrl: 'url' },
  });
  const off = await checkSource(src, { timeoutMs: 3000, allowPrivate: true });
  assert.equal(off.stage_matrix.search.status, 'needs_client_test');
  const on = await checkSource(src, { timeoutMs: 3000, scriptProbe: true, allowPrivate: true });
  assert.equal(on.stage_matrix.search.status, 'passed', on.log.map((x) => x.message).join(' | '));
  assert.ok(on.stage_matrix.search.reason.includes('我的'));
  assert.ok(on.sandbox_events.some((e) => e.kind === 'script_probe'));
});

test('Legado <,A> 分页括号按页选择，首页不再把尖括号编码进 URL', () => {
  assert.equal(expandPageBrackets('https://a.test/list<,{{page}}.html>', 1), 'https://a.test/list');
  assert.equal(expandPageBrackets('https://a.test/list<,{{page}}.html>', 2), 'https://a.test/list{{page}}.html');
  assert.equal(expandPageBrackets('/cat<rexue/,list-p2/,list-p{{page}}/>', 3), '/catlist-p{{page}}/');
});

test('脚本实测兼容 Rhino 解构箭头参数、IIFE 返回值与 X-Requested-With 请求头', () => {
  const syncHttp = () => ({ ok: true, status: 200, body: '{}' });
  const r = runJs('[["a","/a"],["b","/b"]].map([title,uri]=>title + uri).join(",")',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, baseUrl: 'https://site.test/' });
  assert.equal(r.ok, true, r.events.map((e) => e.reason).join('; '));
  assert.equal(r.value, 'a/a,b/b');
  const iife = runJs('(function(){ var h={"X-Requested-With":"XMLHttpRequest"}; return h["X-Requested-With"]; })()',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, baseUrl: 'https://site.test/' });
  assert.equal(iife.ok, true, iife.events.map((e) => e.reason).join('; '));
  assert.equal(iife.value, 'XMLHttpRequest');
});

test('发现入口 url 含内联 @js: 时脚本实测可解析真实地址', async (t) => {
  const server = http.createServer((_, res) => {
    res.end('<div class="book-list"><ul><li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li></ul></div>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const src = baseDraft({
    bookSourceUrl: base,
    searchUrl: '-',
    exploreUrl: JSON.stringify([{ title: '分类', url: '@js:var p=page; "/list" + (p==1?"/":"-"+p)' }]),
    ruleExplore: { bookList: '@css:div.book-list li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
  });
  const on = await checkSource(src, { timeoutMs: 3000, scriptProbe: true, allowPrivate: true });
  assert.equal(on.stage_matrix.discovery.status, 'passed', on.log.map((x) => x.message).join(' | '));
  assert.ok(on.evidence.some((e) => e.url.includes('/list/')));
});
