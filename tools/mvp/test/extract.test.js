'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFromHtml, detectPagination, matchTemplate } = require('../src/extract');
const { checkSource } = require('../src/check');
const { runJs } = require('../src/jsSandbox');
const { evaluateRule } = require('../src/rules');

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

test('GET 表单 + 隐藏字段 + 分页模板 + gb18030 编码 + 候选选择器', () => {
  const html = `<!doctype html><html><head><meta charset="gbk"><title>测试书站</title></head><body>
    <form action="/search" method="get"><input type="hidden" name="site" value="1"><input name="keyword"></form>
    <a href="/search?site=1&keyword=abc&page=2">下一页</a>
    <div class="book-list"><ul><li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li></ul></div>
    <h1 class="book-title">书名</h1><a href="/catalog/1">目录</a><div id="content">正文</div>
  </body></html>`;
  const { draft, notes, charset } = extractFromHtml(html, 'https://example.com/', { charset: 'gbk' });
  assert.equal(charset, 'gb18030');
  assert.match(draft.searchUrl, /site=1/);
  assert.match(draft.searchUrl, /keyword=\{\{key\}\}/);
  assert.match(draft.searchUrl, /page=\{\{page\}\}/);
  assert.match(draft.searchUrl, /"charset": "gb18030"/);
  assert.equal(draft.ruleBookInfo.name, '@css:h1.book-title@text');
  assert.equal(draft.ruleBookInfo.tocUrl, '@css:a[href*="catalog"]@href');
  assert.equal(draft.ruleContent.content, '@css:#content@text');
  assert.ok(notes.some((n) => n.includes('分页模板')));
});

test('POST 表单携带隐藏字段', () => {
  const html = `<form method="post" action="/s"><input type="hidden" name="csrf" value="abc"><input name="kw"></form>`;
  const { draft, formMethod } = extractFromHtml(html, 'https://example.com/');
  assert.equal(formMethod, 'POST');
  assert.match(draft.searchUrl, /"method": "POST"/);
  assert.match(draft.searchUrl, /csrf=abc/);
  assert.match(draft.searchUrl, /kw=\{\{key\}\}/);
});

test('路径分页模板识别', () => {
  const out = detectPagination('https://example.com/list/page/2', []);
  assert.equal(out, 'https://example.com/list/page/{{page}}');
});

test('JSON 数据块生成 JSONPath 草稿', () => {
  const html = `<html><head><title>API 书站</title></head><body>
    <script type="application/json">{"books":[{"name":"书一","url":"/b/1","author":"作者"},{"name":"书二","url":"/b/2"}]}</script>
  </body></html>`;
  const { draft, jsonApi, notes } = extractFromHtml(html, 'https://example.com/');
  assert.equal(jsonApi, true);
  assert.equal(draft.ruleSearch.bookList, '$.books[*]');
  assert.equal(draft.ruleSearch.name, '$.name');
  assert.equal(draft.ruleSearch.bookUrl, '$.url');
  assert.ok(notes.some((n) => n.includes('JSONPath')));
});

test('JS 动态渲染无表单时给可编辑草稿与中文原因', () => {
  const html = `<html><head><title>SPA 站点</title></head><body><div id="root"></div>
    <script>fetch('/api/search?q=' + document.querySelector('input').value)</script></body></html>`;
  const { draft, notes } = extractFromHtml(html, 'https://example.com/');
  assert.equal(draft.searchUrl, '');
  assert.ok(draft.ruleSearch.bookList);
  assert.ok(notes.some((n) => n.includes('JS 动态渲染') || n.includes('异步接口请求')));
});

test('晋江命中站点模板（可用 --template off 关闭）', () => {
  const html = '<html><head><title>免费文库 - 晋江文学城</title></head><body></body></html>';
  const tpl = extractFromHtml(html, 'https://m.jjwxc.net/free');
  assert.equal(tpl.template, 'jjwxc-mobile');
  assert.match(tpl.draft.ruleContent.content, /@textNodes/);
  assert.ok(tpl.notes.some((n) => n.includes('站点模板')));
  const generic = extractFromHtml(html, 'https://m.jjwxc.net/free', {}, { useTemplate: false });
  assert.equal(generic.template, undefined);
  assert.equal(generic.draft.ruleContent.content, 'id.content@text||class.content@text');
  assert.equal(matchTemplate('https://example.com'), null);
});

test('沙箱支持只读 java.getElement.attr 与 @attr(name)、tag.a.p 类选择器', () => {
  const html = '<table><tr><td><a href="onebook.php?novelid=42">《书名》</a><a class="p" href="/p/42">分页</a></td></tr></table>';
  const base = 'http://www.jjwxc.net/bookbase.php';
  const js = runJs('result=java.getElement("@@tag.a.0").text()+"|"+java.getElement("@@tag.a.0").attr("href")+"|"+java.getElement("@@tag.a.p").attr("href")', { html, baseUrl: base });
  assert.equal(js.ok, true);
  assert.equal(js.value, '《书名》|onebook.php?novelid=42|/p/42');
  assert.equal(evaluateRule('tag.a.0@attr(href)', html, base).value, 'onebook.php?novelid=42');
  // 联网脚本仍被拦截，沙箱不放行
  const blocked = runJs('java.getElement("@@tag.a.0").text(); org.jsoup.Jsoup.connect("https://x").get()', { html, baseUrl: base });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errorKind, 'JS_SANDBOX_NETWORK_BLOCKED');
});

test('发现页 @js: 字段在沙箱内真实求值（离线 fixture）', async () => {
  const http = require('node:http');
  const DISCOVER = `<html><head><meta charset="gb18030"><title>晋江分类</title></head><body><table class="cytable"><tbody>
    <tr><td class="sptd">作者</td><td class="sptd">作品</td></tr>
    <tr><td><a href="oneauthor.php?authorid=1">priest</a></td><td><a href="onebook.php?novelid=6502901">《桥头楼上》</a></td></tr>
  </tbody></table></body></html>`;
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=gb18030' });
    res.end(DISCOVER);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const src = baseDraft({
      enabledExplore: true,
      exploreUrl: `${base}/bookbase.php?searchkeywords=&page={{page}}`,
      ruleExplore: {
        bookList: 'tbody@tr!0',
        name: '@js:result=java.getElement("@@tag.a.1").text().replace(/《|》/g,"")',
        bookUrl: '@js:result=java.getElement("@@tag.a.1").attr("href")',
        author: '@js:java.getElement("@@tag.a.0").text()',
      },
    });
    // 无搜索地址时仅验证发现分支能产出首条书，不触发外网
    src.searchUrl = '';
    const result = await checkSource(src, { timeoutMs: 3000 });
    assert.equal(result.stage_matrix.discovery.status, 'passed');
    assert.match(result.stage_matrix.discovery.reason, /桥头楼上/);
    assert.equal(result.sandbox_events.length, 0);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('enabledExplore=false 时跳过发现分支，不误报脚本待实测', async () => {
  const src = baseDraft({
    enabledExplore: false,
    exploreUrl: 'https://example.com/explore',
    ruleExplore: { bookList: 'tbody@tr!0', name: '@js:java.getElement("@@tag.a.0").text()' },
  });
  const result = await checkSource(src, { timeoutMs: 3000 });
  assert.equal(result.stage_matrix.discovery.status, 'not_applicable');
  assert.match(result.stage_matrix.discovery.reason, /enabledExplore=false/);
  assert.ok(result.log.some((x) => x.phase === 'DISCOVERY' && x.message.includes('enabledExplore=false')));
});

test('JSON 接口草稿校验返回 REVIEW 而非 QUARANTINE（软失败不自动禁用）', async (t) => {
  const http = require('node:http');
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ data: [{ name: '书一', url: '/b/1' }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const src = baseDraft({
    bookSourceUrl: base,
    searchUrl: `${base}/api/search?q={{key}}`,
    ruleSearch: { bookList: '$.data[*]', name: '$.name', bookUrl: '$.url' },
  });
  const result = await checkSource(src, { timeoutMs: 3000 });
  assert.equal(result.stage_matrix.search.status, 'needs_client_test');
  assert.equal(result.disposition, 'REVIEW');
});

test('内联 @js: 规则（tag.a.0@data-bid@js:...）与 data-* 属性可求值', () => {
  const html = '<div class="y-list__item"><a class="_bookWrapper" href="//m.qidian.com/chapter/1/0/" data-bid="1050583072"><h2>书一</h2></a></div>';
  const bid = evaluateRule('tag.a.0@data-bid', html, 'https://m.qidian.com/');
  assert.equal(bid.value, '1050583072');
  const r = evaluateRule('tag.a.0@data-bid@js:"/book/" + result + "/"', html, 'https://m.qidian.com/');
  assert.equal(r.needsJs, true);
  assert.equal(r.jsPrefix, 'tag.a.0@data-bid');
  assert.equal(r.jsCode, '"/book/" + result + "/"');
  const js = runJs(r.jsCode, { html, baseUrl: 'https://m.qidian.com/', result: bid.value });
  assert.equal(js.value, '/book/1050583072/');
});

test('沙箱：表达式型脚本返回表达式值，语句型脚本返回 result', () => {
  assert.equal(runJs('"/book/" + result + "/"', { result: '42' }).value, '/book/42/');
  assert.equal(runJs('var a = result; return a + "!"', { result: 'x' }).value, 'x!');
  assert.equal(runJs('result = result + "1"', { result: 'abc' }).value, 'abc1');
});

test('反爬/风控拦截页给出中文原因并按软失败处理（REVIEW，不自动禁用）', async (t) => {
  const http = require('node:http');
  const wafBody = '<html><head><title>WAF拦截页面</title></head><body>您的请求已中断 访问拦截</body></html>';
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/search')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<div class="y-list__item"><a href="/book/1/" data-bid="1"><h2>书一</h2></a></div>');
    } else {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(wafBody);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const src = baseDraft({
    bookSourceUrl: base,
    searchUrl: `${base}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:.y-list__item', name: 'tag.h2@text', bookUrl: 'tag.a.0@href' },
    ruleBookInfo: { name: 'tag.h1@text' },
    ruleToc: { chapterList: '@css:a[href]' },
    ruleContent: { content: 'id.content@text' },
  });
  const result = await checkSource(src, { timeoutMs: 3000 });
  assert.equal(result.stage_matrix.info.error_kind, 'ANTI_CRAWL_BLOCK');
  assert.match(result.stage_matrix.info.reason, /反爬/);
  assert.equal(result.disposition, 'REVIEW');
  assert.notEqual(result.verdict, 'invalid');
});

test('部分链路失败定位具体环节：failedStages 列出 failed 环节，边界情况归到卡住的第一环', () => {
  const { failedStages, STAGE_LABELS } = require('../src/check');
  const st = (search, discovery, info, toc, content) => ({
    search: { status: search }, discovery: { status: discovery }, info: { status: info }, toc: { status: toc }, content: { status: content },
  });
  // 正常：直接列出 failed 的环节
  assert.deepEqual(failedStages(st('passed', 'not_applicable', 'passed', 'failed', 'failed')), ['toc', 'content']);
  assert.deepEqual(failedStages(st('failed', 'not_applicable', 'skipped', 'skipped', 'skipped')), ['search']);
  assert.deepEqual(failedStages(st('passed', 'failed', 'failed', 'passed', 'passed')), ['discovery', 'info']);
  // 边界：搜索链接不可解析 → 归到搜索
  assert.deepEqual(failedStages(st('not_applicable', 'not_applicable', 'skipped', 'skipped', 'skipped')), ['search']);
  // 边界：搜索命中但首条书缺链接，导致目录/正文 skipped → 归到搜索
  assert.deepEqual(failedStages(st('passed', 'not_applicable', 'passed', 'skipped', 'skipped')), ['search']);
  // 边界：详情规则缺失（info skipped）但目录/正文通过 → 归到详情
  assert.deepEqual(failedStages(st('passed', 'not_applicable', 'skipped', 'passed', 'passed')), ['info']);
  assert.deepEqual(STAGE_LABELS, { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' });
});
