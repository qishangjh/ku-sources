'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { checkSource } = require('../src/check');
const { selectElements } = require('../src/rules');

const FIXTURES = path.join(__dirname, 'fixtures', 'chuangshi');

function fixtureSource(base) {
  return {
    bookSourceName: '创世中文',
    bookSourceType: 0,
    bookSourceUrl: base,
    enabled: true,
    enabledExplore: true,
    bookSourceGroup: '正版书城',
    bookSourceComment: '// 修复：搜索与榜单发现改绑当前站点结构；目录改取详情页 ul.catalogue；正文改 id.article@html',
    searchUrl: `${base}/search/{{key}}`,
    exploreUrl: `新书月票榜::${base}/rank/549720_1\n畅销榜::${base}/rank/526080_1\n人气榜::${base}/rank/548507_1`,
    ruleSearch: {
      author: '.book-info .author@text',
      bookList: '@css:li.book-list',
      bookUrl: '.book-head a@href',
      coverUrl: '.cover@style##url\\(([^)]+)\\)##$1',
      intro: '.book-intro@text',
      name: '.book-title@text',
      checkKeyWord: '我的',
    },
    ruleBookInfo: {
      coverUrl: 'meta[property="og:image"]@content',
      intro: 'meta[property="og:description"]@content',
      lastChapter: 'meta[property="og:novel:latest_chapter_name"]@content',
      name: 'meta[property="og:novel:book_name"]@content',
      tocUrl: '',
    },
    ruleExplore: {
      author: '.author@text',
      bookList: '@css:.book-simple',
      bookUrl: '.book-head a@href',
      coverUrl: '.cover@style##url\\(([^)]+)\\)##$1',
      intro: '.book-intro@text',
      name: '.book-title@text',
    },
    ruleToc: {
      chapterList: '@css:ul.catalogue>li.catalogue-list@tag.a',
      chapterName: '@css:.catalogue-list__title@text',
      chapterUrl: 'href',
    },
    ruleContent: {
      content: 'id.article@html',
      themeAware: 'False',
    },
  };
}

function fixtureBody(file, base) {
  return fs.readFileSync(path.join(FIXTURES, file), 'utf-8')
    .replace(/https:\/\/chuangshi\.qq\.com/g, base)
    .replace(/\/\/chuangshi\.qq\.com/g, base);
}

test('创世中文 #6 目录与正文规则修复：离线四链通过', async (t) => {
  let base = '';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    let file = '';
    if (pathname === '/search/我的') file = 'search.html';
    else if (pathname === '/rank/549720_1') file = 'discovery.html';
    else if (/^\/detail\/\d+$/.test(pathname)) file = 'detail.html';
    else if (/^\/read\/\d+\/\d+$/.test(pathname)) file = 'content.html';
    if (!file) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fixtureBody(file, base));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  base = `http://127.0.0.1:${server.address().port}`;

  const result = await checkSource(fixtureSource(base), { timeoutMs: 12000 });
  assert.equal(result.all_four_pass, true, JSON.stringify(result.failed_reasons));
  assert.equal(result.disposition, 'ENABLE');
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(result.stage_matrix.discovery.status, 'passed');
  assert.equal(result.stage_matrix.info.status, 'passed');
  assert.equal(result.stage_matrix.toc.status, 'passed');
  assert.equal(result.stage_matrix.content.status, 'passed');
});

test('创世中文 #6 旧目录规则失效，新声明式规则命中详情页最新章节', () => {
  const html = fixtureBody('detail.html', 'https://chuangshi.qq.com');
  assert.equal(selectElements('class.index_area@a', html, 'https://chuangshi.qq.com/detail/44911618').hits, 0);
  const sel = selectElements('@css:ul.catalogue>li.catalogue-list@tag.a', html, 'https://chuangshi.qq.com/detail/44911618');
  assert.equal(sel.needsJs, false);
  assert.ok(sel.hits >= 3);
});
