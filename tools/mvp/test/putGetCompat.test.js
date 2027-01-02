'use strict';
/** Legado 声明式 @put:/@get: 变量绑定与 ruleBookInfo.init 兼容性回归。 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { evaluateRule, splitPutRule, parsePutMap, resolveGetVars } = require('../src/rules');
const { checkSource } = require('../src/check');

const DETAIL_HTML = `<!doctype html><html><head>
<meta property="og:novel:book_name" content="杀神"/>
<meta property="og:novel:author" content="逆苍天"/>
<meta property="og:novel:category" content="玄幻"/>
<meta property="og:novel:latest_chapter_name" content="第一千六百零八章"/>
<meta property="og:description" content="欢迎光临(www.38xs.com)观看小说:芸芸众生。"/>
<meta property="og:image" content="https://img.example.com/1.jpg"/>
</head><body><div id="list"><dl><dd><a href="/1/2.html">第一章</a></dd></dl></div><div id="content">正文内容测试</div></body></html>`;

const INIT = `@put:{n:"[property$=book_name]@content",
a:"[property$=author]@content",
k:"[property~=category|status|update_time]@content",
l:"[property$=latest_chapter_name]@content",
i:"[property$=description]@content",
c:"[property$=image]@content"}`;

test('splitPutRule / parsePutMap 正确拆分带引号与逗号的多键值对', () => {
  const { main, putBody } = splitPutRule(`$.bookName||$.book_name@put:{book:id, other:"$.author"}`);
  assert.equal(main, '$.bookName||$.book_name');
  assert.deepEqual(parsePutMap(putBody), [
    { key: 'book', rule: 'id' },
    { key: 'other', rule: '$.author' },
  ]);
  assert.equal(splitPutRule('@js:java.log("@put:{a:1}")').putBody, null);
});

test('ruleBookInfo.init 的 @put 变量可由 @get 读取并支持 ## 替换', () => {
  const vars = Object.create(null);
  const init = evaluateRule(INIT, DETAIL_HTML, 'https://example.com/1/', { vars });
  assert.equal(init.needsJs, false);
  assert.equal(vars.n, '杀神');
  assert.equal(vars.a, '逆苍天');
  assert.equal(vars.k, '玄幻');
  assert.equal(vars.l, '第一千六百零八章');
  assert.equal(vars.c, 'https://img.example.com/1.jpg');
  assert.equal(evaluateRule('@get:{n}', DETAIL_HTML, '', { vars }).value, '杀神');
  assert.equal(evaluateRule('@get:{i}##.*观看小说:', DETAIL_HTML, '', { vars }).value, '芸芸众生。');
  assert.equal(evaluateRule('https://example.com/book/@get:{n}/volumes', DETAIL_HTML, '', { vars }).value, 'https://example.com/book/杀神/volumes');
  assert.equal(resolveGetVars('@get:{missing}', vars), '');
});

test('JSON 书源规则中的 @put / @get 变量绑定', () => {
  const vars = Object.create(null);
  const json = { bookName: '测试书', id: 42 };
  const r = evaluateRule('$.bookName@put:{book:id}', JSON.stringify(json), 'https://example.com/', { vars, json });
  assert.equal(r.value, '测试书');
  assert.equal(vars.book, '42');
  assert.equal(evaluateRule('https://example.com/book/@get:{book}/chapters', '', 'https://example.com/', { vars }).value, 'https://example.com/book/42/chapters');
});

test('checkSource 在详情阶段先执行 ruleBookInfo.init 并让 @get 字段通过', async (t) => {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.url.startsWith('/search')) {
      // 站点搜索端点故障：返回「找不到」空结果页
      res.end('<html><body>找不到您要搜索的内容</body></html>');
    } else if (req.url.startsWith('/discover')) {
      res.end('<html><body><div id="hotcontent"><div class="item"><dl><dt><a href="/1/">杀神</a><span>逆苍天</span></dt><dd>简介</dd></dl></div></div></body></html>');
    } else if (req.url === '/1/') {
      res.end(DETAIL_HTML);
    } else if (req.url === '/1/2.html') {
      res.end('<html><body><div id="content">正文内容测试</div></body></html>');
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const source = {
    bookSourceName: 'PutGet测试源',
    bookSourceUrl: base,
    bookSourceType: 0,
    searchUrl: `${base}/search.html?keyword={{key}}`,
    exploreUrl: `${base}/discover.html`,
    ruleSearch: { bookList: '.result li', name: 'a@text', bookUrl: 'a@href' },
    ruleExplore: { bookList: '#hotcontent .item', name: 'dl dt a@text', bookUrl: 'dl dt a@href' },
    ruleBookInfo: {
      init: INIT,
      name: '@get:{n}',
      author: '@get:{a}',
      intro: '@get:{i}##.*观看小说:',
      tocUrl: '',
    },
    ruleToc: { chapterList: '#list dd a', chapterName: 'text', chapterUrl: 'href' },
    ruleContent: { content: '#content@text' },
  };
  const result = await checkSource(source, { timeoutMs: 3000, allowPrivate: true });
  // 严格口径：搜索空结果不再由发现分支兜底判通过，但发现分支仍应完成 checkBook（info/content passed）
  assert.equal(result.verdict, 'unknown', JSON.stringify(result.stages));
  assert.equal(result.stage_matrix.info.status, 'passed');
  assert.equal(result.stage_matrix.content.status, 'passed');
  assert.ok(result.log.some((l) => String(l.message || '').includes('ruleBookInfo.init=passed')));
});
