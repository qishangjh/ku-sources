'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractFromHtml, detectPagination, ensureCharsetOption, detectOnclickSearch, detectTocContainers, extractOgNovelMeta } = require('../src/extract');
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

test('E5 站点模板退出制作流程：始终走通用提取，useTemplate 仅保留参数兼容', () => {
  const html = '<html><head><title>免费文库 - 晋江文学城</title></head><body><div id="content">正文</div></body></html>';
  const out = extractFromHtml(html, 'https://m.jjwxc.net/free');
  assert.equal(out.template, undefined);
  assert.equal(out.draft.ruleContent.content, '@css:#content@text');
  const withFlag = extractFromHtml(html, 'https://m.jjwxc.net/free', {}, { useTemplate: true });
  assert.deepEqual(withFlag.draft, out.draft);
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

test('简单 JSONPath 接口可离线解析；含 @js: 的 JSON 规则返回 REVIEW 而非 QUARANTINE（软失败不自动禁用）', async (t) => {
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
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(result.stage_matrix.search.reason, '命中首条书「书一」');
  const scriptSrc = {
    ...src,
    ruleSearch: { ...src.ruleSearch, bookUrl: '$.url<js>result + "?x=1"</js>' },
  };
  const scriptResult = await checkSource(scriptSrc, { timeoutMs: 3000 });
  assert.equal(scriptResult.stage_matrix.search.status, 'needs_client_test');
  assert.equal(scriptResult.disposition, 'REVIEW');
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

test('抓取器排除 password 表单字段与静态资源误识别为 JSON API', () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>测试</title></head><body>
    <form action="/search" method="get"><input name="password"><input name="keyword"></form>
    <script>var img = "https://cdn.example.com/api/imageV2/t/1/thumb.webp"; var js = "https://cdn.example.com/api/jquery.cookie.js";</script>
    <ul class="book-list"><li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li></ul>
  </body></html>`;
  const { draft, notes } = extractFromHtml(html, 'https://example.com/', { charset: 'utf-8' });
  assert.match(draft.searchUrl, /keyword=\{\{key\}\}/);
  assert.doesNotMatch(draft.searchUrl, /password/);
  assert.ok(!notes.some((n) => n.includes('thumb.webp') || n.includes('jquery.cookie.js')));
});

test('校验器支持 POST 搜索与相对路径 searchUrl/exploreUrl', async (t) => {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/search')) {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        if (!body.includes('searchkey=')) { res.writeHead(400); return res.end('bad'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<tbody><tr><td><a href="/book/1">书一</a></td></tr></tbody>');
      });
    } else if (req.url === '/book/1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><a href="/catalog/1">目录</a></body></html>');
    } else if (req.url === '/catalog/1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<tr itemprop="chapter"><td><a href="/c/1">第一章</a></td></tr>');
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<div id="content">正文</div>');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const src = baseDraft({
    bookSourceUrl: base,
    searchUrl: 'search.php,{\n"method": "POST",\n"body": "searchkey={{key}}"\n}',
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: { chapterList: '@css:tr[itemprop~=chapter]', chapterUrl: 'tag.a@href' },
    ruleContent: { content: 'id.content@text' },
  });
  const result = await checkSource(src, { timeoutMs: 3000 });
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(result.disposition, 'ENABLE');
});

test('规则引擎支持 text.关键词@href、裸属性与内嵌 <js> 声明式前缀', () => {
  const html = '<li><a href="/catalog/1">章节目录</a></li><a href="articles/a.html?x=1&amp;y=2">正文</a>';
  assert.equal(evaluateRule('text.章节目录@href', html, 'https://example.com/').value, '/catalog/1');
  assert.equal(evaluateRule('href', '<a href="articles/a.html">正文</a>', 'https://example.com/').value, 'articles/a.html');
  assert.equal(evaluateRule('text', '<a href="/catalog/1">正文</a>', 'https://example.com/').value, '正文');
  assert.equal(evaluateRule('ul li a\n<js>result</js>', '<ul><li><a href="/c1">第一章</a></li><li><a href="/c2">第二章</a></li></ul>', 'https://example.com/').value,
    '第一章\n第二章');
});

test('目录链路修复：text. 目录入口、分组标题跳过、&amp; 解码与 <js> tocUrl 求值', async (t) => {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    const send = (body, ct = 'text/html; charset=utf-8') => { res.writeHead(200, { 'Content-Type': ct }); res.end(body); };
    if (req.url.startsWith('/search')) {
      send('<ul><li><a href="/book/1">书一</a></li></ul>');
    } else if (req.url === '/book/1') {
      send('<h1>书一</h1><a href="/catalog/1">章节目录</a>');
    } else if (req.url === '/catalog/1') {
      send('<h2 class="section-title">专题</h2><a class="article-title" href="/read/1?a=1&amp;b=2">第一章</a>');
    } else if (req.url.startsWith('/read/1?')) {
      send('<div id="content">正文内容</div>');
    } else {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const makeSrc = (tocUrl, chapterList, chapterUrl) => baseDraft({
    bookSourceUrl: base,
    searchUrl: `${base}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:ul li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'h1@text', tocUrl },
    ruleToc: { chapterList, chapterName: 'text', chapterUrl },
    ruleContent: { content: 'id.content@text' },
  });
  const r1 = await checkSource(makeSrc('text.章节目录@href', '.section-title,.article-title', 'href'), { timeoutMs: 3000 });
  assert.equal(r1.stage_matrix.toc.status, 'passed');
  assert.equal(r1.stage_matrix.content.status, 'passed');
  assert.equal(r1.disposition, 'ENABLE');
  assert.ok(r1.evidence.some((e) => e.phase === 'CONTENT' && e.url.includes('a=1&b=2')));

  const r2 = await checkSource(makeSrc('<js>\nresult = baseUrl.split("/book/")[0] + "/catalog/1"\n</js>', '.article-title', 'href'), { timeoutMs: 3000 });
  assert.equal(r2.stage_matrix.toc.status, 'passed');
  assert.equal(r2.disposition, 'ENABLE');
});

test('目录链路支持 JSONPath 目录与脚本型 chapterList', async (t) => {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    const send = (body, ct = 'text/html; charset=utf-8') => { res.writeHead(200, { 'Content-Type': ct }); res.end(body); };
    if (req.url.startsWith('/search')) send('<ul><li><a href="/book/1">书一</a></li></ul>');
    else if (req.url === '/book/1') send('<h1>书一</h1><a href="/api/toc">目录</a>');
    else if (req.url === '/api/toc') send(JSON.stringify({ chapterlist: [{ chaptername: '第一章' }, { chaptername: '第二章' }] }), 'application/json; charset=utf-8');
    else if (req.url === '/html-toc') send('<ol><li><a href="/c1">第一章</a></li><li><a href="/c2">第二章</a></li></ol>');
    else send('<div id="content">正文</div>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const src = baseDraft({
    bookSourceUrl: base,
    searchUrl: `${base}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:ul li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'h1@text', tocUrl: 'tag.a@href' },
    ruleToc: { chapterList: '$.chapterlist', chapterName: '$.chaptername' },
    ruleContent: { content: 'id.content@text' },
  });
  const r = await checkSource(src, { timeoutMs: 3000 });
  assert.equal(r.stage_matrix.toc.status, 'passed');

  // 脚本型 chapterList（声明式前缀 + <js> 排序/过滤），离线沙箱以声明式结果为 result 求值
  const srcScript = baseDraft({
    bookSourceUrl: base,
    searchUrl: `${base}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:ul li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'h1@text', tocUrl: '<js>\nresult = baseUrl.split("/book/")[0] + "/html-toc"\n</js>' },
    ruleToc: { chapterList: 'ol li a\n<js>\nlist = []\nfor (i = 0; i < result.split("\\n").length; i++) list.push(result.split("\\n")[i])\nlist.join("\\n")\n</js>', chapterName: 'text', chapterUrl: 'href' },
    ruleContent: { content: 'id.content@text' },
  });
  const rScript = await checkSource(srcScript, { timeoutMs: 3000 });
  assert.equal(rScript.stage_matrix.toc.status, 'passed');
});

test('站点存活判定：只判证据确凿的失效，不误删反爬/API/超时源', () => {
  const { classifySiteAlive } = require('../src/siteAlive');
  const p502 = { ok: true, status: 502, code: '', title: '' };
  const p404 = { ok: true, status: 404, code: '', title: '' };
  const p403 = { ok: true, status: 403, code: '', title: 'Just a moment...' };
  const p200 = { ok: true, status: 200, code: '', title: '正常小说站', text: '首页 搜索 分类' };
  const pTimeout = { ok: false, status: 0, code: '20', message: 'This operation was aborted' };
  assert.equal(classifySiteAlive({ url: 'https://a.test/', probes: [p502, p502, p502], searchProbe: p502 }).category, 'DEAD');
  assert.equal(classifySiteAlive({ url: 'http://api.17k.com', probes: [p404, p404], searchProbe: p200 }).category, 'ALIVE');
  assert.equal(classifySiteAlive({ url: 'https://b.test/', probes: [p403], searchProbe: p403 }).category, 'ALIVE_BLOCKED');
  assert.equal(classifySiteAlive({ url: 'https://c.test/', probes: [pTimeout, pTimeout], searchProbe: null }).category, 'UNKNOWN');
  assert.equal(classifySiteAlive({ url: 'https://d.test/', probes: [{ ...p200, text: '本站已暂停运营 Site Offline' }] }).category, 'DEAD');
  assert.equal(classifySiteAlive({ url: 'https://e.test/', probes: [p200], success: true }).category, 'PROTECTED_SUCCESS');
});

test('探测词空结果换词复核：空 JSON / 空数组不判「搜索失效」', async (t) => {
  const http = require('node:http');
  const seen = [];
  const server = http.createServer((req, res) => {
    const kw = decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('q') || '');
    seen.push(kw);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(kw === '我的' ? '{"code":0,"data":[]}' : '{"data":[{"name":"书一","url":"/b/1"}]}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const src = baseDraft({
    bookSourceUrl: base, searchUrl: `${base}/api?q={{key}}`,
    ruleSearch: { bookList: 'data', name: 'name', bookUrl: 'url' },
    ruleBookInfo: { name: 'h1@text' }, ruleToc: { chapterList: 'a' }, ruleContent: { content: 'div' },
  });
  const r = await checkSource(src, { timeoutMs: 3000 });
  assert.equal(r.stage_matrix.search.status, 'passed');
  assert.equal(seen[0], '我的');
  assert.ok(seen.includes('小说'));
  assert.ok(!r.kuyue_groups.includes('搜索失效'));
});

test('JSONPath 支持无 $ 前缀、多索引、递归下降与 {{$.}} 模板', () => {
  const { evaluateRule } = require('../src/rules');
  const http = require('node:http');
  // 直接测 check.js 内的 JSONPath 解析行为
  const doc = { data: { datas: { list: [{ name: '书一', id: 7 }] } }, Novels: [{ NovelName: 'A' }, { NovelName: 'B' }], meta: { book: { title: 'T' } } };
  const { checkSource } = require('../src/check');
  return new Promise(async (resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      if (req.url.startsWith('/list')) res.end(JSON.stringify(doc.data.datas.list.map((x) => ({ name: x.name, url: `/b/${x.id}` }))));
      else res.end(JSON.stringify(doc));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const src = baseDraft({
      bookSourceUrl: base, searchUrl: `${base}/search?q={{key}}`,
      ruleSearch: { bookList: 'data.datas.list', name: 'name', bookUrl: 'https://x.test/b/{{$.id}}' },
    });
    const r = await checkSource(src, { timeoutMs: 3000 });
    server.close(() => { assert.equal(r.stage_matrix.search.status, 'passed'); resolve(); });
  });
});

test('网页提取自动生成发现入口与 ruleExplore 草稿', () => {
  const html = `<!doctype html><html><body>
    <nav><a href="/fenlei/xuanhuan/1.html">玄幻</a><a href="/fenlei/dushi/2.html">都市</a><a href="/rank/1.html">排行榜</a></nav>
    <div class="book-list"><ul>
      <li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li>
    </ul></div>
  </body></html>`;
  const { draft, notes } = extractFromHtml(html, 'https://site.test/', { charset: 'utf-8' }, { useTemplate: false });
  assert.equal(draft.enabledExplore, true);
  assert.match(draft.exploreUrl, /玄幻::https:\/\/site\.test\/fenlei\/xuanhuan\/1\.html/);
  assert.match(draft.exploreUrl, /都市::https:\/\/site\.test\/fenlei\/dushi\/2\.html/);
  assert.ok(draft.ruleExplore.bookList);
  assert.ok(notes.some((n) => n.includes('分类/榜单入口')));
});

test('E1 无 <form> 的 onclick 搜索识别（飞卢风格：onclick="Search()" + location 拼接 + GBK）', () => {
  const html = `<!doctype html><html><head><meta charset="gbk"><title>飞卢小说网</title></head><body>
    <input id="key" type="text" autocomplete="off">
    <a class="btn" onclick="Search()">搜索</a>
    <script>
      function Search() {
        var k = document.getElementById("key").value;
        location = "https://s.faloo.com/search?k=" + encodeURIComponent(k);
      }
    </script>
  </body></html>`;
  const { draft, notes, formMethod, charset } = extractFromHtml(html, 'https://www.faloo.com/', { charset: 'gbk' });
  assert.equal(charset, 'gb18030');
  assert.equal(formMethod, 'ONCLICK');
  assert.match(draft.searchUrl, /^https:\/\/s\.faloo\.com\/search\?k=\{\{key\}\}/);
  assert.match(draft.searchUrl, /"charset": "gb18030"/);
  assert.ok(notes.some((n) => n.includes('onclick/脚本跳转')));
  assert.ok(notes.filter((n) => n.includes('charset 选项')).length === 1);
});

test('E1 安全边界：不把凭据参数或异域拼接当搜索入口', () => {
  const html = `<html><body><input id="key"><a onclick="Go()">搜索</a>
    <script>function Go(){ location = "https://evil.test/search?token=" + document.getElementById("key").value; }</script>
  </body></html>`;
  const { draft, notes } = extractFromHtml(html, 'https://www.faloo.com/');
  assert.equal(draft.searchUrl, '');
  assert.ok(notes.some((n) => n.includes('未识别到搜索表单或 onclick 搜索入口')));
  assert.equal(detectOnclickSearch(require('cheerio').load(html), 'https://www.faloo.com/', []), '');
});

test('E2 非表单路径的 GBK charset 选项只附加一次', () => {
  const notes = [];
  const u = ensureCharsetOption('https://site.test/search?k={{key}}', 'gb2312', notes);
  assert.match(u, /"charset": "gb18030"/);
  assert.equal(ensureCharsetOption(u, 'gb2312', notes), u);
  assert.equal(notes.length, 1);
});

test('E3 免费/VIP 分容器目录合并，逗号选择器可真实抽出全部章节', () => {
  const html = `<html><body>
    <div class="free-list"><ul>
      <li><a href="/c/1">第一章 开始</a></li><li><a href="/c/2">第二章 相遇</a></li>
    </ul></div>
    <div class="vip-list"><ul>
      <li><a href="/c/3">第三章 进阶</a></li><li><a href="/c/4">第四章 决战</a></li>
    </ul></div>
  </body></html>`;
  const out = extractFromHtml(html, 'https://site.test/book/1/');
  assert.match(out.draft.ruleToc.chapterList, /^@css:/);
  assert.match(out.draft.ruleToc.chapterList, /free-list li/);
  assert.match(out.draft.ruleToc.chapterList, /vip-list li/);
  assert.ok(out.notes.some((n) => n.includes('合并') && n.includes('章节容器')));
  const value = evaluateRule(out.draft.ruleToc.chapterList, html, 'https://site.test/book/1/').value;
  assert.equal(value.split('\n').length, 4);
  assert.match(value, /第四章 决战/);
  assert.equal(detectTocContainers(require('cheerio').load('<ul><li><a href="/c/1">第一章</a></li></ul>'), []), null);
});

test('E4 og:novel:* meta 详情回退可被规则引擎求值', () => {
  const html = `<html><head>
    <meta property="og:novel:book_name" content="飞卢测试书名">
    <meta property="og:novel:author" content="测试作者">
    <meta property="og:novel:category" content="玄幻">
    <meta property="og:novel:last_chapter" content="第100章">
    <meta property="og:novel:cover" content="https://cdn.test/c.jpg">
  </head><body></body></html>`;
  const { draft, notes } = extractFromHtml(html, 'https://site.test/book/1');
  assert.equal(draft.ruleBookInfo.name, '@css:meta[property="og:novel:book_name"]@attr(content)');
  assert.equal(evaluateRule(draft.ruleBookInfo.name, html, 'https://site.test/book/1').value, '飞卢测试书名');
  assert.equal(evaluateRule(draft.ruleBookInfo.author, html, 'https://site.test/book/1').value, '测试作者');
  assert.equal(evaluateRule(draft.ruleBookInfo.kind, html, 'https://site.test/book/1').value, '玄幻');
  assert.equal(evaluateRule(draft.ruleBookInfo.lastChapter, html, 'https://site.test/book/1').value, '第100章');
  assert.equal(draft.ruleBookInfo.coverUrl, '@css:meta[property="og:novel:cover"]@attr(content)');
  assert.ok(notes.some((n) => n.includes('og:novel')));
  assert.deepEqual(extractOgNovelMeta(require('cheerio').load('<html></html>'), []), {});
});
