'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { checkSource } = require('../src/check');
const { selectElements } = require('../src/rules');

const FIXTURES = path.join(__dirname, 'fixtures', 'xiifan');
const PAGES = {
  '/search.html': 'search.html',
  '/novel/289790.html': 'book.html',
  '/book/289022/4bf75080ba250.html': 'chap.html',
};

function fixtureSource(base) {
  return {
    bookSourceName: '星星小说2',
    bookSourceType: 0,
    bookSourceUrl: base,
    enabled: true,
    enabledExplore: false,
    searchUrl: '/search.html,{"method":"POST","body":"keyword={{key}}"}',
    ruleSearch: {
      author: 'class.info@tag.span.0@text##作者：',
      bookList: 'class.search-list@tag.li',
      bookUrl: 'class.tit@href',
      coverUrl: 'class.pic@src',
      intro: 'class.intro@text',
      kind: 'class.info@tag.em.0@text',
      name: 'class.tit@text',
      checkKeyWord: '我的',
    },
    ruleBookInfo: {
      author: 'class.book-info@class.info@tag.span.1@tag.a@text',
      coverUrl: 'class.book-info@tag.dt@tag.img@src',
      intro: 'class.book-info@class.intro@class.content@text',
      kind: 'class.book-info@class.info@tag.span.0@text##分类：',
      lastChapter: 'class.attentions@tag.li.0@tag.a@text',
      name: 'class.book-info@tag.h2@text',
    },
    ruleToc: {
      chapterList: 'class.bookshelf-list@tag.li@tag.a',
      chapterName: 'text',
      chapterUrl: 'href',
    },
    ruleContent: {
      content: 'id.chapterContent@html##<!--go-->|<!--over-->##',
      themeAware: 'False',
    },
  };
}

test('星星小说2 #382 声明式目录修复：离线四链通过', async (t) => {
  let base = '';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = PAGES[url.pathname];
    if (!file) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    if (req.method === 'POST') req.resume();
    const body = fs.readFileSync(path.join(FIXTURES, file), 'utf-8')
      .replace(/https:\/\/m\.xiifan\.com/g, base);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  base = `http://127.0.0.1:${server.address().port}`;

  const result = await checkSource(fixtureSource(base), { timeoutMs: 12000 });
  assert.equal(result.all_four_pass, true, JSON.stringify(result.failed_reasons));
  assert.equal(result.disposition, 'ENABLE');
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(result.stage_matrix.info.status, 'passed');
  assert.equal(result.stage_matrix.toc.status, 'passed');
  assert.equal(result.stage_matrix.content.status, 'passed');
});

test('星星小说2 #382 原 <js> 目录规则不可静态判定，声明式规则可直接命中（回归锚点）', () => {
  const html = fs.readFileSync(path.join(FIXTURES, 'book.html'), 'utf-8');
  const base = 'https://m.xiifan.com/novel/289790.html';
  const origJs = 'var html=result;var start=html.indexOf(\'bookshelf-list\');result=JSON.stringify([]);';
  assert.equal(selectElements(`<js>\n${origJs}\n</js>\n$.[*]`, html, base).needsJs, true);
  const sel = selectElements('class.bookshelf-list@tag.li@tag.a', html, base);
  assert.equal(sel.needsJs, false);
  assert.ok(sel.hits >= 10);
});
