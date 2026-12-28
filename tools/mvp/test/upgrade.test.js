'use strict';
process.env.KU_ALLOW_PRIVATE = '1';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { evaluateRule, selectElements, extractJs } = require('../src/rules');
const { runJsCore } = require('../src/jsRuntimeCore');
const { runJs, runJsAsync, TEST_COMPAT_SYNC_HTTP } = require('../src/jsSandbox');
const { checkSource } = require('../src/check');

const noopHttp = () => ({ ok: true, status: 200, body: '{}' });
const probeCtx = (extra = {}) => ({
  scriptProbe: true, html: '', baseUrl: 'http://x/', syncHttp: noopHttp,
  [TEST_COMPAT_SYNC_HTTP]: true, ...extra,
});

// ==================== P0-1 !n 排除索引 ====================
test('P0-1 !n 排除索引：!0 / !1 / !-1 / 越界 / 链式 / && || / 空集合', () => {
  const html = '<ul id="chapters"><li><a>第一章</a></li><li><a>第二章</a></li><li><a>第三章</a></li></ul>';
  assert.equal(evaluateRule('id.chapters@tag.li!0@textNodes', html).value, '第二章\n第三章');
  assert.equal(evaluateRule('id.chapters@tag.li!1@textNodes', html).value, '第一章\n第三章');
  assert.equal(evaluateRule('id.chapters@tag.li!-1@textNodes', html).value, '第一章\n第二章');
  assert.equal(evaluateRule('id.chapters@tag.li!9@textNodes', html).value, '第一章\n第二章\n第三章');
  assert.equal(evaluateRule('id.chapters@tag.li!-9@textNodes', html).value, '第一章\n第二章\n第三章');
  assert.equal(evaluateRule('id.chapters@tag.a!0@textNodes', html).value, '第二章\n第三章');
  assert.equal(evaluateRule('id.chapters@tag.li!0@tag.a@textNodes', html).value, '第二章\n第三章');
  const twoLists = html + '<ul id="chapters2"><li><a>第四章</a></li><li><a>第五章</a></li></ul>';
  assert.equal(evaluateRule('tag.ul!0@tag.li!1@textNodes', twoLists).value, '第四章');
  assert.equal(evaluateRule('id.missing@tag.li!0@text', html).value, '');
  const one = '<ul id="one"><li>唯一</li></ul>';
  assert.equal(evaluateRule('id.one@tag.li!0@text', one).value, '');
  assert.equal(evaluateRule('id.one@tag.li!1@text', one).value, '唯一');
  assert.equal(evaluateRule('id.chapters@tag.li!0@textNodes&&id.one@tag.li@text', html + one).value, '第二章\n第三章\n唯一');
  assert.equal(evaluateRule('id.missing@tag.li!0@textNodes||id.chapters@tag.li!0@textNodes', html).value, '第二章\n第三章');
  // POC JVM 对照用例：id.chapters@tag.a!0@text 期望「第二章 修习」
  const pocHtml = '<div id="chapters"><a href="/chapter/1">第一章 陨落的天才</a><a href="/chapter/2">第二章 修习</a></div>';
  assert.equal(evaluateRule('id.chapters@tag.a!0@text', pocHtml).value, '第二章 修习');
  assert.equal(selectElements('id.chapters@tag.a!0', pocHtml).hits, 1);
});

// ==================== P0-2 return 包装语义 ====================
test('P0-2 脚本实测含 return 的各类包装均返回真实值（无 ok:true 空结果）', () => {
  const cases = [
    ['function f(a){ return a*2; } result = f(3);', '6'],
    ['const f = x => { return x + 1; }; result = f(4);', '5'],
    ['(function(){ return 7; })()', '7'],
    ['let a = 1; a + 2', '3'],
    ['result = "ok" // 尾随行注释', 'ok'],
    ['async function f(){ await 0; } result = typeof f;', 'function'],
    ['function g(){ /* c */ return "中文"; } result = g();  ', '中文'],
  ];
  for (const [code, expect] of cases) {
    const r = runJsCore(code, probeCtx());
    assert.equal(r.ok, true, `${code}: ${r.events.map((e) => e.reason).join(';')}`);
    assert.equal(r.value, expect, code);
    assert.ok(String(r.value).length > 0, '不允许 ok:true 空结果');
  }
});

test('P0-2 非 probe 只读路径与隔离进程路径同样正确', async () => {
  const code = 'function f(a){ return a*2; } result = f(3);';
  const direct = runJsCore(code, { html: '', baseUrl: 'http://x/' });
  assert.equal(direct.ok, true);
  assert.equal(direct.value, '6');
  const isolated = await runJsAsync(code, { scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(isolated.ok, true, isolated.events.map((e) => e.reason).join(';'));
  assert.equal(isolated.value, '6');
});

// ==================== P0-4 隔离 fail-closed ====================
test('P0-4 生产入口传入函数型 syncHttp 一律 fail-closed，无 sandbox_compat', async () => {
  const fn = () => ({ ok: true, status: 200, body: '{}' });
  const sync = runJs('result = 1;', { scriptProbe: true, syncHttp: fn, html: '', baseUrl: 'http://x/' });
  const asyncR = await runJsAsync('result = 1;', { scriptProbe: true, syncHttp: fn, html: '', baseUrl: 'http://x/' });
  for (const r of [sync, asyncR]) {
    assert.equal(r.ok, false);
    assert.equal(r.errorKind, 'JS_SANDBOX_COMPAT_FORBIDDEN');
    assert.ok(!r.events.some((e) => e.kind === 'sandbox_compat'));
    assert.ok(r.events.some((e) => e.kind === 'sandbox_compat_forbidden'));
  }
});

test('P0-4 checkSource(scriptProbe:true) 走真实隔离进程并返回隔离元数据', async () => {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/token')) return res.end('{"token":"t1"}');
    const kw = decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('q') || '');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ data: [{ name: '书·' + kw, url: '/b/1' }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const src = {
      bookSourceName: '隔离测试源', bookSourceUrl: base, bookSourceType: 0,
      searchUrl: '<js>let t = JSON.parse(java.ajax(baseUrl + "/token")).token; result = baseUrl + "/api?q={{key}}&t=" + t;</js>',
      ruleSearch: { bookList: 'data', name: 'name', bookUrl: 'url' },
      ruleBookInfo: { name: 'name' }, ruleToc: { chapterList: 'a' }, ruleContent: { content: 'div' },
    };
    const r = await checkSource(src, { scriptProbe: true, allowPrivate: true, timeoutMs: 5000 });
    assert.equal(r.stage_matrix.search.status, 'passed', r.log.map((x) => x.message).join(' | '));
    assert.ok(!r.sandbox_events.some((e) => e.kind === 'sandbox_compat'));
    assert.ok(r.sandbox_events.some((e) => e.kind === 'script_probe'));
    assert.equal(r.isolation.isolated, true);
    assert.equal(r.isolation.degraded, false);
    assert.equal(r.isolation.scriptProbe, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('P0-4 隔离进程内超时/请求上限/2MiB/私网拒绝仍生效', async () => {
  const timeout = await runJsAsync('while(true){}', { scriptProbe: false, timeoutMs: 1000, html: '', baseUrl: 'http://x/' });
  assert.equal(timeout.ok, false);
  assert.equal(timeout.errorKind, 'JS_SANDBOX_TIMEOUT');
  assert.equal(timeout.isolation.isolated, true);
  const server = http.createServer((_, res) => res.end('{}'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/api';
    const limit = await runJsAsync('for(let i=0;i<10;i++) java.ajax("' + url + '"); result="done";', {
      scriptProbe: true, maxRequests: 2, allowPrivate: true, html: '', baseUrl: 'http://x/',
    });
    assert.equal(limit.ok, false);
    assert.equal(limit.errorKind, 'JS_PROBE_REQUEST_LIMIT');
  } finally { await new Promise((r) => server.close(r)); }
  const denied = await runJsAsync('result = java.ajax("http://169.254.169.254/latest/meta-data/");', {
    scriptProbe: true, allowPrivate: true, html: '', baseUrl: 'http://x/',
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.errorKind, 'JS_PROBE_NETWORK_ERROR');
});

// ==================== P0-3 jsLib ====================
test('P0-3 jsLib 正常加载、this.java 可用、只读/probe 行为一致', async () => {
  const lib = 'function wrap(s){ const {java} = this; return "[" + java.getString("h1@text") + ":" + s + "]"; }';
  const p = await runJsAsync('result = wrap("A");', { jsLib: lib, scriptProbe: true, html: '<h1>标题</h1>', baseUrl: 'http://x/' });
  assert.equal(p.ok, true, p.events.map((e) => e.reason).join(';'));
  assert.equal(p.value, '[标题:A]');
  assert.ok(p.events.some((e) => e.kind === 'js_lib_loaded'));
  const ro = await runJsAsync('result = wrap("A");', { jsLib: lib, scriptProbe: false, html: '<h1>标题</h1>', baseUrl: 'http://x/' });
  assert.equal(ro.ok, true);
  assert.equal(ro.value, '[标题:A]');
  // 建议 1：对齐酷阅 SharedJsScope，JSON 形式 jsLib 只 eval 绝对 URL 值，非 URL 值忽略
  const jsonLib = JSON.stringify({ a: 'function j2(s){ return "{" + s + "}"; }' });
  const j = await runJsAsync('result = typeof j2;', { jsLib: jsonLib, scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(j.ok, true);
  assert.equal(j.value, 'undefined');
});

test('P0-3 jsLib 语法/运行错误分阶段诊断，不吞错', async () => {
  const syn = await runJsAsync('result = 1;', { jsLib: 'function broken( {', scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(syn.ok, false);
  assert.equal(syn.errorKind, 'JS_LIB_SYNTAX_ERROR');
  assert.ok(syn.events.some((e) => e.kind === 'js_lib_error' && e.stage === 'jsLib'));
  const rt = await runJsAsync('result = 1;', { jsLib: 'throw new Error("lib boom");', scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(rt.ok, false);
  assert.equal(rt.errorKind, 'JS_LIB_ERROR');
  const url = await runJsAsync('result = 1;', { jsLib: JSON.stringify({ core: 'https://site.test/lib.js' }), scriptProbe: false, html: '', baseUrl: 'http://x/' });
  assert.equal(url.ok, false);
  assert.equal(url.errorKind, 'JS_LIB_URL_UNSUPPORTED');
});

test('P0-3 jsLib 跨任务/跨书源零泄漏，1.42MB 样本有明确策略', async () => {
  const lib = 'function secretLib(){ return "LEAK"; }';
  const first = await runJsAsync('result = secretLib();', { jsLib: lib, scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(first.value, 'LEAK');
  const second = await runJsAsync('result = typeof secretLib;', { scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(second.ok, true);
  assert.equal(second.value, 'undefined');
  // 1.42MB 且含未受控网络 API（复现番茄小说真实样本特征）：安全拒绝并给出明确诊断，绝不静默截断
  let blocked = 'function __net(){ return new XMLHttpRequest(); }\n';
  for (let i = 0; i < 2828; i++) blocked += `function __b${i}(x){return x+${i};}\n`;
  if (Buffer.byteLength(blocked) < 1423224) blocked += '/*' + 'A'.repeat(1423224 - Buffer.byteLength(blocked) - 10) + '*/';
  const big = await runJsAsync('result = 1;', { jsLib: blocked, scriptProbe: true, html: '', baseUrl: 'http://x/', timeoutMs: 12000 });
  assert.equal(big.ok, false);
  assert.equal(big.errorKind, 'JS_SANDBOX_NETWORK_BLOCKED');
  // 1.42MB 合法 jsLib 可完整加载（2828 个函数），证明上限与堆足够
  let valid = '';
  for (let i = 0; i < 2828; i++) valid += `function __f${i}(x){return x+${i};}\n`;
  valid += '/*' + 'A'.repeat(1423224 - Buffer.byteLength(valid) - 10) + '*/';
  const ok = await runJsAsync('result = __f2827(1);', { jsLib: valid, scriptProbe: true, html: '', baseUrl: 'http://x/', timeoutMs: 12000 });
  assert.equal(ok.ok, true, ok.events.map((e) => e.reason).join(';'));
  assert.equal(ok.value, '2828');
  // 超过 2MiB 明确拒绝
  const huge = await runJsAsync('result = 1;', { jsLib: '/*' + 'A'.repeat(2 * 1024 * 1024) + '*/', scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(huge.ok, false);
  assert.equal(huge.errorKind, 'JS_SANDBOX_PAYLOAD_LIMIT');
});

// ==================== P1-5 @webjs: ====================
test('P1-5 @webjs: 返回显式结构化诊断，不再空值伪成功', async () => {
  const r = extractJs('@webjs:return 1;');
  assert.equal(r, '@webjs:return 1;');
  const out = await runJsAsync(r, { scriptProbe: true, html: '<html></html>', baseUrl: 'http://x/' });
  assert.equal(out.ok, false);
  assert.equal(out.errorKind, 'JS_WEBJS_UNSUPPORTED');
  assert.ok(out.events.some((e) => e.kind === 'webjs_unsupported' && e.api === '@webjs:'));
});

// ==================== P1-6 六个高频 Java API ====================
test('P1-6 java.timeFormat 支持毫秒/字符串/格式串/UTC 偏移与非法输入', () => {
  const out = runJsCore(`
    const a = java.timeFormat(1700000000000);
    const b = java.timeFormat("1700000000000");
    const c = java.timeFormat(1700000000000, "yyyy-MM-dd HH:mm:ss", 8);
    result = a + "|" + b + "|" + c + "|" + java.timeFormat("not-a-time");
  `, probeCtx());
  assert.equal(out.ok, true, out.events.map((e) => e.reason).join(';'));
  const parts = out.value.split('|');
  assert.equal(parts[0], parts[1]);
  assert.match(parts[0], /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  assert.match(parts[2], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal(parts[3], '');
});

test('P1-6 java.t2s 使用 Apache-2.0 OpenCC 映射做真实繁简转换', () => {
  const out = runJsCore('result = java.t2s("繁體中文書名測試");', probeCtx());
  assert.equal(out.ok, true);
  assert.equal(out.value, '繁体中文书名测试');
  assert.equal(runJsCore('result = java.t2s("");', probeCtx()).value, '');
  assert.equal(runJsCore('result = java.t2s("ABC123");', probeCtx()).value, 'ABC123');
});

test('P1-6 java.getElements 返回带 text/html/attr/select 的元素对象', () => {
  const html = '<ul class="list"><li><a href="/1">书一</a></li><li><a href="/2">书二</a></li></ul>';
  const out = runJsCore('var els = java.getElements("@css:ul.list li"); result = els.length + "|" + els[0].text() + "|" + els[0].select("a").attr("href");',
    probeCtx({ html, baseUrl: 'http://x/' }));
  assert.equal(out.ok, true, out.events.map((e) => e.reason).join(';'));
  assert.equal(out.value, '2|书一|/1');
  assert.equal(runJsCore('result = java.getElements(".nothing").length;', probeCtx({ html })).value, '0');
});

test('P1-6 java.getStringList 支持 HTML/JSON 规则与 isUrl 绝对化去重', () => {
  const html = '<ul><li><a href="/a">一</a></li><li><a href="/b">二</a></li></ul>';
  const a = runJsCore('result = java.getStringList("tag.li@tag.a@text", content).join(",");', probeCtx({ html, vars: { content: html } }));
  assert.equal(a.ok, true, a.events.map((e) => e.reason).join(';'));
  assert.equal(a.value, '一,二');
  const b = runJsCore('result = java.getStringList("tag.li@tag.a@href", content, true).join(",");',
    probeCtx({ html, baseUrl: 'http://x/dir/', vars: { content: html } }));
  assert.equal(b.value, 'http://x/a,http://x/b');
  const c = runJsCore('result = java.getStringList("$.list[*].title", JSON.stringify({list:[{title:"甲"},{title:"乙"}]})).join(",");', probeCtx());
  assert.equal(c.value, '甲,乙');
});

test('P1-6 java.base64DecodeToByteArray 返回可索引字节数组，空值返回 null', () => {
  const out = runJsCore(`
    var bytes = java.base64DecodeToByteArray("AAAA");
    result = bytes.length + "|" + bytes[0] + "|" + java.base64DecodeToByteArray("  ") + "|" + java.base64DecodeToByteArray("___-", 8).length;
  `, probeCtx());
  assert.equal(out.ok, true, out.events.map((e) => e.reason).join(';'));
  assert.equal(out.value, '3|0|null|3');
});

test('P1-6 java.ajaxAll 全部经受控 syncHttp 与请求上限，返回 StrResponse 形态', async () => {
  const calls = [];
  const syncHttp = (opts) => {
    calls.push(opts.url);
    return opts.url.includes('bad') ? { ok: false, status: 403, body: '', error: 'HTTP 403' }
      : { ok: true, status: 200, body: 'BODY:' + opts.url, url: opts.url };
  };
  const ok = await runJsAsync('var rs = java.ajaxAll(["http://x/a", "http://x/b"]); result = rs.map(r => r.body).join("|");',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, html: '', baseUrl: 'http://x/' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 'BODY:http://x/a|BODY:http://x/b');
  assert.equal(calls.length, 2);
  const partial = await runJsAsync('var rs = java.ajaxAll(["http://x/good", "http://x/bad"]); result = rs.map(r => r.ok + ":" + r.status).join("|");',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, html: '', baseUrl: 'http://x/' });
  assert.equal(partial.ok, true);
  assert.equal(partial.value, 'true:200|false:0');
  const limit = await runJsAsync('java.ajaxAll(["http://x/1","http://x/2","http://x/3"]);',
    { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, maxRequests: 2, html: '', baseUrl: 'http://x/' });
  assert.equal(limit.ok, false);
  assert.equal(limit.errorKind, 'JS_PROBE_REQUEST_LIMIT');
});

// ==================== P1-7 结构化未实现 API 诊断 ====================
test('P1-7 未实现 java.* 返回 JAVA_API_UNSUPPORTED 且保留 typeof 探测语义', async () => {
  const out = await runJsAsync('result = java.startBrowser("http://x/");', { scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(out.ok, false);
  assert.equal(out.errorKind, 'JAVA_API_UNSUPPORTED');
  assert.ok(out.events.some((e) => e.kind === 'java_api_unsupported' && e.api === 'java.startBrowser'));
  const probe = await runJsAsync('result = typeof java.startBrowser;', { scriptProbe: true, html: '', baseUrl: 'http://x/' });
  assert.equal(probe.ok, true);
  assert.equal(probe.value, 'undefined');
  const ro = await runJsAsync('result = java.ajax("http://x/");', { scriptProbe: false, html: '', baseUrl: 'http://x/' });
  assert.equal(ro.ok, false);
  assert.equal(ro.errorKind, 'JS_SANDBOX_NETWORK_BLOCKED');
});

test('P1-7 checkSource 不把失败脚本记成 passed', async () => {
  const server = http.createServer((req, res) => {
    const q = decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('q') || '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body><ul class="result-list"><li><a href="/b/1">书·' + q + '</a></li></ul></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const src = {
      bookSourceName: '失败脚本源', bookSourceUrl: base, bookSourceType: 0,
      searchUrl: base + '/search?q={{key}}',
      ruleSearch: { bookList: '@js:result = java.startBrowser("http://x/");', name: 'name', bookUrl: 'url' },
      ruleBookInfo: { name: 'name' }, ruleToc: { chapterList: 'a' }, ruleContent: { content: 'div' },
    };
    const r = await checkSource(src, { scriptProbe: true, allowPrivate: true });
    const step = (r.steps || []).find((s) => /bookList/.test(s.field));
    assert.ok(step, JSON.stringify(r.steps));
    assert.notEqual(step.status, 'passed');
    assert.ok(!(r.sandbox_events || []).some((e) => e.kind === 'sandbox_compat'));
  } finally { await new Promise((r) => server.close(r)); }
});

// ==================== B2 真实语料 Java 集合 / StrResponse 语义 ====================
test('B2 java.getElements/getStringList 兼容 Java List 方法与 JS 数组行为', () => {
  const html = '<ul class="list"><li><a class="btn" href="/1">书一</a></li><li><a class="btn" href="/2">书二</a></li></ul>';
  // 真实语料写法（一流小说/废文网/笔趣阁121/漫蛙）
  const out = runJsCore(`
    var els = java.getElements("@css:ul.list li");
    var arr = els.toArray();
    var joined = [];
    for (var i = 0; i < els.size(); i++) joined.push(els.get(i).select("a").attr("href"));
    var btn = java.getElements("@css:a.btn").attr("href");
    result = els.size() + "|" + els.length + "|" + arr.length + "|" + els.map(function(x){return x.text();}).join(",") + "|" + joined.join(",") + "|" + btn + "|" + els.text();
  `, probeCtx({ html, baseUrl: 'http://x/' }));
  assert.equal(out.ok, true, out.events.map((e) => e.reason).join(';'));
  assert.equal(out.value, '2|2|2|书一,书二|/1,/2|/1|书一书二');

  const sl = runJsCore(`
    var l = java.getStringList("tag.li@tag.a@href", content, true);
    var out = [];
    for (var i = 0; i < l.size(); i++) out.push(String(l.get(i)));
    result = l.size() + "|" + l.toArray().length + "|" + out.join(",") + "|" + Array.from(l).length;
  `, probeCtx({ html, baseUrl: 'http://x/dir/', vars: { content: html } }));
  assert.equal(sl.ok, true, sl.events.map((e) => e.reason).join(';'));
  assert.equal(sl.value, '2|2|http://x/1,http://x/2|2');

  const empty = runJsCore('var e = java.getElements(".nothing"); result = e.size() + "|" + e.attr("href") + "|" + e.text() + "|" + e.select("a").size() + "|" + e.toArray().length;',
    probeCtx({ html }));
  assert.equal(empty.ok, true, empty.events.map((e) => e.reason).join(';'));
  assert.equal(empty.value, '0|||0|0');
});

test('B2 java.ajaxAll 返回项兼容 body()/raw().code()/callTime()/url()/code()', async () => {
  const syncHttp = (opts) => ({ ok: true, status: 200, body: 'BODY:' + opts.url, url: opts.url, headers: { 'content-type': 'text/html' } });
  const out = await runJsAsync(`
    var rs = java.ajaxAll(["http://x/a", "http://x/b"]);
    result = rs.size() + "|" + rs.get(1).body() + "|" + rs[0].body + "|" + rs[0].raw().code() + "|" + rs[0].code() + "|" + rs[0].url() + "|" + (typeof rs[0].callTime()) + "|" + rs[0].headers()["content-type"] + "|" + rs[0].isSuccessful();
  `, { scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, html: '', baseUrl: 'http://x/' });
  assert.equal(out.ok, true, out.events.map((e) => e.reason).join(';'));
  assert.equal(out.value, '2|BODY:http://x/b|BODY:http://x/a|200|200|http://x/a|number|text/html|true');
});

// ==================== B3 checkSource 路径最大 jsLib 不触发 payload 上限 ====================
test('B3 1.42MB 合法 jsLib 走 checkSource 路径不触发 JS_SANDBOX_PAYLOAD_LIMIT', async () => {
  const server = http.createServer((req, res) => {
    const q = decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('q') || '');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body><ul class="result-list"><li><a href="/b/1">书·' + q + '</a></li></ul></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const bigJsLib = '/*' + 'x'.repeat(1420000) + '*/\nfunction hugeLib(s){ return "[" + s + "]"; }';
    const src = {
      bookSourceName: '大 jsLib 源', bookSourceUrl: base, bookSourceType: 0,
      jsLib: bigJsLib,
      searchUrl: base + '/search?q={{key}}',
      ruleSearch: { bookList: '@js:result = hugeLib("ok");', name: 'name', bookUrl: 'url' },
      ruleBookInfo: { name: 'name' }, ruleToc: { chapterList: 'a' }, ruleContent: { content: 'div' },
    };
    const r = await checkSource(src, { scriptProbe: true, allowPrivate: true });
    assert.ok(!(r.sandbox_events || []).some((e) => e.error_kind === 'JS_SANDBOX_PAYLOAD_LIMIT' || /超过大小上限/.test(String(e.reason || ''))),
      JSON.stringify(r.sandbox_events).slice(0, 500));
    assert.notEqual(r.stage_matrix?.search?.error_kind, 'JS_SANDBOX_PAYLOAD_LIMIT');
  } finally { await new Promise((r) => server.close(r)); }
});

// ==================== B4 JSON 形式 jsLib URL 加载纳入请求预算 ====================
test('B4 JSON jsLib URL 加载受 maxRequests 限制且只 eval 绝对 URL 值', async () => {
  const calls = [];
  const syncHttp = (opts) => {
    calls.push(opts.url);
    return { ok: true, status: 200, body: 'function fromLib(){ return "LIB:" + ' + calls.length + '; }', url: opts.url };
  };
  const jsonLib = JSON.stringify({ ignored: 'function ignored(){return 1;}', u1: 'http://x/1.js', u2: 'http://x/2.js', u3: 'http://x/3.js' });
  const limited = await runJsAsync('result = typeof fromLib;', {
    scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, maxRequests: 1,
    jsLib: jsonLib, html: '', baseUrl: 'http://x/',
  });
  assert.equal(limited.ok, false);
  assert.equal(limited.errorKind, 'JS_PROBE_REQUEST_LIMIT');
  assert.equal(calls.length, 1);

  calls.length = 0;
  const ok = await runJsAsync('result = fromLib() + "|" + typeof ignored;', {
    scriptProbe: true, [TEST_COMPAT_SYNC_HTTP]: true, syncHttp, maxRequests: 1,
    jsLib: JSON.stringify({ ignored: 'function ignored(){return 1;}', u1: 'http://x/1.js' }),
    html: '', baseUrl: 'http://x/',
  });
  assert.equal(ok.ok, true, ok.events.map((e) => e.reason).join(';'));
  assert.equal(ok.value, 'LIB:1|undefined');
  assert.equal(calls.length, 1);
});
