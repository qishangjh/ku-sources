'use strict';
/**
 * TASK-2026-12-28-03：Node 搜索/发现 URL 模板解析与 Python 权威引擎对齐回归。
 * 覆盖 656 条真实语料静态扫描、58 条受影响书源抽样、请求前预检与 checkSource 生产路径不传脏 URL。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 在加载 check.js 之前替换 fetch 层，记录所有实际发往 httpGet/httpRequest 的 URL（不发真实网络）
const fetchPath = require.resolve('../src/fetch');
const realFetch = require(fetchPath);
const httpCalls = [];
const fakeFetch = {
  ...realFetch,
  httpGet: async (url, opts) => {
    httpCalls.push({ url: String(url), method: 'GET', opts });
    return { ok: false, status: 0, body: '', contentType: '', charset: '', bytes: 0, elapsedMs: 0, url: String(url), finalUrl: String(url), error: 'MOCK_NETWORK_DISABLED' };
  },
  httpRequest: async (url, opts = {}) => {
    httpCalls.push({ url: String(url), method: opts.method || 'GET', opts });
    return { ok: false, status: 0, body: '', contentType: '', charset: '', bytes: 0, elapsedMs: 0, url: String(url), finalUrl: String(url), error: 'MOCK_NETWORK_DISABLED' };
  },
};
require.cache[fetchPath].exports = fakeFetch;

const parser = require('../src/templateParser');
const { checkSource, parseSearchUrl, parseExploreUrls, expandPageBrackets } = require('../src/check');

const CORPUS = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../sources/full-670-normalized.json'), 'utf-8'));
const VERIFIED = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../sources/verified.json'), 'utf-8'));
const DIRTY_RE = /[<>]|\{\{|\}\}|,\{|[\r\n]/;
const BASE = 'https://example.com/';
const byName = (name) => {
  const s = CORPUS.find((x) => x.bookSourceName === name);
  assert.ok(s, `语料缺少样本 ${name}`);
  return s;
};
const baseDraft = (extra = {}) => ({
  bookSourceName: '模板对齐样本', bookSourceUrl: BASE, bookSourceType: 0, enabled: true, weight: 0,
  ruleSearch: { bookList: 'tag.a', bookUrl: 'tag.a@href', name: 'tag.a@text' },
  ruleBookInfo: { name: 'tag.a@text' },
  ruleToc: { chapterList: 'tag.a', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
  ruleContent: { content: 'div' },
  ...extra,
});

test('P0-1 搜索选项块：多行 POST + {{key}}、嵌套 headers、白名单与脱敏', () => {
  const src = byName('三八小说2');
  const t = parseSearchUrl(src.searchUrl, src.bookSourceUrl, '我的');
  assert.equal(t.blocking_reason, '');
  assert.equal(t.url, 'https://www.38xs.com/search.html');
  assert.equal(t.options.method, 'POST');
  assert.equal(t.options.body, 'searchtype=all&searchkey=%E6%88%91%E7%9A%84');

  const nested = '/search?q={{key}},{\n  "method": "post",\n  "body": "kw={{key}}&p={{page-1}}",\n  "headers": {"User-Agent": "Test/1.0", "Cookie": "secret=1"}\n}';
  const n = parseSearchUrl(nested, BASE, '我的');
  assert.equal(n.blocking_reason, '');
  assert.equal(n.url, 'https://example.com/search?q=%E6%88%91%E7%9A%84');
  assert.equal(n.options.body, 'kw=%E6%88%91%E7%9A%84&p=0');
  assert.deepEqual(n.options.headers, { 'User-Agent': 'Test/1.0' });
});

test('P0-1 单引号/截断/非法选项：受限安全解析或明确 blocking_reason，禁止静默 GET', () => {
  const loose = parseSearchUrl("/s?k={{key}},{'method': 'POST', 'body': 'keyword={{key}}'}", BASE, '我的');
  assert.equal(loose.blocking_reason, '');
  assert.equal(loose.options.method, 'POST');
  assert.equal(loose.options.body, 'keyword=%E6%88%91%E7%9A%84');

  const webview = parseSearchUrl(byName('笔趣阁7').searchUrl, byName('笔趣阁7').bookSourceUrl, '我的');
  assert.equal(webview.blocking_reason, '');
  assert.equal(webview.options.method, 'GET');

  const bad = parseSearchUrl("/s?k={{key}},{alert(1)}", BASE, '我的');
  assert.equal(bad.error_kind, 'TEMPLATE_UNRESOLVABLE');
  assert.ok(bad.blocking_reason.includes('选项块'));
  assert.ok(!DIRTY_RE.test(bad.url), bad.url);

  const truncated = parseSearchUrl('/s?k={{key}},{\n  "method": "POST",\n  "body": "k={{key}', BASE, '我的');
  assert.equal(truncated.error_kind, 'TEMPLATE_UNRESOLVABLE');
  assert.ok(!truncated.url.includes(',{'));
  assert.ok(!DIRTY_RE.test(truncated.url));
});

test('P0-2 分页括号、<{{page}}>/<1> 归一化、encodeURIComponent(key) 与 page 算术', () => {
  assert.equal(expandPageBrackets('/list/<,{{page}}.html>', 1), '/list/');
  assert.equal(expandPageBrackets('/list/<a,b,c>/{{page}}', 3), '/list/c/{{page}}');
  assert.equal(expandPageBrackets('/list/<a,b,c>/{{page}}', 99), '/list/c/{{page}}');
  assert.equal(expandPageBrackets('/page=<{{page}}>', 1), '/page={{page}}');
  const enc = parseSearchUrl(byName('笔趣阁124').searchUrl, byName('笔趣阁124').bookSourceUrl, '我的');
  assert.equal(enc.blocking_reason, '');
  assert.equal(enc.url, 'https://www.biquge.xin/search/result.html?searchtype=novelname&searchkey=%E6%88%91%E7%9A%84');
  const custom = parseSearchUrl(byName('自制书源【永久有效】').searchUrl, byName('自制书源【永久有效】').bookSourceUrl, '我的');
  assert.equal(custom.url, 'https://api.rouwenapp.com/reader/book/search?app_key=4037465544&page=1&keyword=%E6%88%91%E7%9A%84&bookSource=po18to');
  const math = parseSearchUrl('/api?offset={{(page-1)*22}}&q={{key}}', BASE, '我的');
  assert.equal(math.url, 'https://example.com/api?offset=0&q=%E6%88%91%E7%9A%84');
  assert.equal(math.blocking_reason, '');
});

test('P0-3/P1-5 发现 URL：JSON 数组、:: 多行、纯 URL、截断回退与统一 resolveItem', () => {
  const s38 = byName('三八小说2');
  const eps = parseExploreUrls(s38.exploreUrl, s38.bookSourceUrl);
  assert.equal(eps.length, 18);
  assert.equal(eps[0].url, 'https://www.38xs.com/XuanHuan/');
  assert.ok(eps.every((x) => !DIRTY_RE.test(x.url)));

  const cs = byName('创世中文');
  const csEps = parseExploreUrls(cs.exploreUrl, cs.bookSourceUrl);
  assert.equal(csEps.length, 15);
  assert.equal(csEps[0].url, 'http://chuangshi.qq.com/bk/xz1gx3/p/1.html');

  assert.equal(parseExploreUrls('/rank.html', BASE)[0].url, 'https://example.com/rank.html');
  assert.deepEqual(parseExploreUrls('-', BASE), []);
  assert.ok(parseExploreUrls('@js:java.ajax("x")', BASE)[0].script, '整条 @js: 发现规则保持脚本软失败语义');
  assert.equal(parseExploreUrls('[{"url":"{{java.xxx}}"},{"url":"/ok"}]', BASE)[0].error, 'JS_UNOBSERVABLE');
  const truncated = parseExploreUrls('[{"title":"a","url":"/a.html"},{"title":"b","url":"/b.html"', BASE);
  assert.deepEqual(truncated.map((x) => x.url), ['https://example.com/a.html', 'https://example.com/b.html']);
  const withOpts = parseExploreUrls('[{"url":"https://h.4399.com/wap/offlinegame.htm,{\'webView\':true}"}]', BASE);
  assert.equal(withOpts[0].url, 'https://h.4399.com/wap/offlinegame.htm');
});

test('P0-3 validateRequestUrl 预检非法 URL，零异常且不发请求', () => {
  for (const bad of ['http://example.com/<,{{page}}.html>', 'http://example.com/a\nb', 'javascript:alert(1)', '/relative?q={{key}}', 'https://example.com/page=<1>']) {
    assert.ok(parser.validateRequestUrl(bad), bad);
  }
  assert.equal(parser.validateRequestUrl('https://example.com/search?q=abc'), '');
  assert.ok(!DIRTY_RE.test(parser.safeUrlField('{{cookie.removeCookie(x)}}\n/search/book,{"method":"POST"}')));
});

test('P0-4 全量 656 条真实语料静态扫描：0 异常、0 可请求脏 URL', () => {
  assert.equal(CORPUS.length, 656);
  let blocked = 0;
  let exploreCount = 0;
  for (const src of CORPUS) {
    const t = parseSearchUrl(String(src.searchUrl || ''), String(src.bookSourceUrl || ''), '我的');
    if (t.blocking_reason) {
      blocked++;
      assert.ok(!DIRTY_RE.test(t.url), `${src.bookSourceName}: ${t.url}`);
    } else if (t.url) {
      assert.equal(parser.validateRequestUrl(t.url), '', `${src.bookSourceName}: ${t.url}`);
      assert.ok(!DIRTY_RE.test(t.url), `${src.bookSourceName}: ${t.url}`);
    }
    const eps = parseExploreUrls(String(src.exploreUrl || ''), String(src.bookSourceUrl || ''));
    exploreCount += eps.length;
    for (const ep of eps) {
      if (ep.url) {
        assert.equal(parser.validateRequestUrl(ep.url), '', `${src.bookSourceName}: ${ep.url}`);
        assert.ok(!DIRTY_RE.test(ep.url), `${src.bookSourceName}: ${ep.url}`);
      }
    }
  }
  assert.ok(blocked > 0 && blocked < 100, `blocked=${blocked}`);
  assert.ok(exploreCount > 1000, `exploreCount=${exploreCount}`);
});

test('P0-4 固化 12 条真实受影响书源（含 verified.json 样本）离线回归', () => {
  const samples = [
    '三八小说2', '笔趣阁7', '自制书源【永久有效】', '笔趣阁124', '盒子游戏', '创世中文',
    '和图书', '网易', '笔趣阁92', '百度小说 #一程', '抖音小说1', '八一中文3',
  ];
  const verifiedNames = new Set(VERIFIED.map((x) => x.bookSourceName));
  assert.ok(samples.some((n) => verifiedNames.has(n)), '应包含至少一条 ENABLE 书源');
  for (const name of samples) {
    const src = byName(name);
    assert.doesNotThrow(() => {
      const t = parseSearchUrl(String(src.searchUrl || ''), String(src.bookSourceUrl || ''), '我的');
      const eps = parseExploreUrls(String(src.exploreUrl || ''), String(src.bookSourceUrl || ''));
      if (t.url && !t.blocking_reason) assert.equal(parser.validateRequestUrl(t.url), '', `${name}: ${t.url}`);
      for (const ep of eps) if (ep.url) assert.equal(parser.validateRequestUrl(ep.url), '', `${name}: ${ep.url}`);
    }, name);
  }
});

test('P0-4 checkSource 生产路径不向 httpGet/httpRequest 传入脏 URL，非法选项阻断并结构化诊断', async () => {
  httpCalls.length = 0;
  const src = baseDraft({
    searchUrl: "/search?k={{key}},{alert(1)}",
    exploreUrl: 'x::/list/<,{{page}}.html>\ny::/page=<{{page}}>',
  });
  const r = await checkSource(src, { timeoutMs: 1000 });
  assert.equal(r.stage_matrix.search.error_kind, 'TEMPLATE_UNRESOLVABLE');
  assert.ok(r.log.some((x) => x.error_kind === 'TEMPLATE_UNRESOLVABLE' || /选项块/.test(x.message)));
  assert.ok(httpCalls.every((c) => !DIRTY_RE.test(c.url)), JSON.stringify(httpCalls.map((c) => c.url)));
});

test('GBK/GB2312 searchUrl 选项按 charset 编码 {{key}}（GET 与 POST body）', () => {
  const get = parseSearchUrl('http://www.111bz.cc/modules/article/search.php?searchkey={{key}},{"charset":"gbk"}', 'http://www.111bz.cc', '我的');
  assert.equal(get.url, 'http://www.111bz.cc/modules/article/search.php?searchkey=%CE%D2%B5%C4');
  const post = parseSearchUrl('https://www.52shuku123.org/modules/article/search.php,{"body":"searchkey={{key}}&action=login","charset":"GBK","method":"POST"}', 'https://www.52shuku123.org', '我的');
  assert.equal(post.options.method, 'POST');
  assert.equal(post.options.body, 'searchkey=%CE%D2%B5%C4&action=login');
  const utf8 = parseSearchUrl('https://example.com/s?q={{key}}', 'https://example.com', '我的');
  assert.equal(utf8.url, 'https://example.com/s?q=%E6%88%91%E7%9A%84');
});
