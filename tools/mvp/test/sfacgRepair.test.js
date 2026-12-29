'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { checkSource, validateS0 } = require('../src/check');

const FIXTURES = path.join(__dirname, 'fixtures', 'sfacg');
const PAGES = {
  '/': 'search.html',
  '/Novel/173494': 'book.html',
  '/Novel/173494/MainIndex/': 'toc.html',
  '/Novel/173494/274447/2352176/': 'content.html',
};

function repairedSource(baseUrl) {
  return {
    bookSourceName: '行轻小说',
    bookSourceType: 0,
    bookSourceUrl: baseUrl,
    enabled: true,
    enabledCookieJar: false,
    enabledExplore: false,
    searchUrl: '/?Key={{key}}&S=1&SS=0',
    ruleSearch: {
      author: 'tag.li.1@text##.+综合信息：\\s*([^\\/]+).*##$1',
      bookList: 'class.comic_cover@tag.ul',
      bookUrl: 'tag.a@href',
      coverUrl: 'tag.img@src',
      intro: 'tag.li.1@text##.+\\d+:\\d+\\s*(.+).*##$1',
      lastChapter: 'tag.li.1@text##.+\\/(\\d+\\/\\d+\\/\\d+).*##$1',
      name: 'tag.a@text',
      checkKeyWord: '我的',
    },
    ruleBookInfo: {
      kind: 'class.tag-list@class.text@text',
      tocUrl: 'text.点击阅读@href',
    },
    ruleToc: {
      chapterList: 'class.catalog-list@tag.ul@tag.li@tag.a',
      chapterName: 'text',
      chapterUrl: 'href',
    },
    ruleContent: {
      content: 'class.article-content font16@html',
      themeAware: 'False',
    },
  };
}

test('行轻小说 #99 修复：稳定类选择器 + 离线四链全通', async (t) => {
  let base = '';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const file = PAGES[url.pathname];
    if (!file) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const html = fs.readFileSync(path.join(FIXTURES, file), 'utf-8').replace(/https:\/\/book\.sfacg\.com/g, base);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  base = `http://127.0.0.1:${server.address().port}`;
  const source = repairedSource(base);
  assert.deepEqual(validateS0(source), []);

  const result = await checkSource(source, { timeoutMs: 10000 });
  assert.equal(result.verdict, 'valid');
  assert.equal(result.disposition, 'ENABLE');
  assert.equal(result.all_four_pass, true);
  for (const stage of ['search', 'info', 'toc', 'content']) {
    assert.equal(result.stage_matrix[stage].status, 'passed', `${stage}: ${result.stage_matrix[stage].reason}`);
  }
});

test('行轻小说 #99 修复点：位置选择器无类标记，改为 class.comic_cover 后可静态核验', () => {
  const html = fs.readFileSync(path.join(FIXTURES, 'search.html'), 'utf-8');
  const { selectElements } = require('../src/rules');
  const oldExpr = 'tag.form@tag.table.-2@tag.ul';
  const newExpr = 'class.comic_cover@tag.ul';
  // 权威引擎只按 class/id token 判定声明式命中，旧位置式无 token 且依赖表格序号
  assert.equal(/(?:class|id)\.[A-Za-z0-9_-]+|(?:^|[@\s])[.#][A-Za-z0-9_-]+/.test(oldExpr), false);
  assert.match(newExpr, /class\.comic_cover/);
  assert.equal(selectElements(oldExpr, html, 'http://s.sfacg.com/').hits, 30);
  assert.ok(selectElements(newExpr, html, 'http://s.sfacg.com/').hits >= 20);
});
