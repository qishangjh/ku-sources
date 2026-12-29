'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { checkSource } = require('../src/check');
const { selectElements } = require('../src/rules');

const FIXTURES = path.join(__dirname, 'fixtures', '17k');

function fixtureSource(base) {
  return {
    bookSourceName: '17k小说',
    bookSourceType: 0,
    bookSourceUrl: 'http://api.17k.com',
    enabled: true,
    enabledExplore: true,
    bookSourceGroup: '综合书源',
    bookSourceComment: '// 修复：搜索/发现 API 正常，改绑 PC 详情页目录与章节列表，章节链接指向 H5 正文页 id.Context article',
    searchUrl: `${base}/api/search?keyword={{key}}&page={{page}}`,
    exploreUrl: `人气总榜::${base}/api/rank?page={{page}}`,
    ruleSearch: {
      author: '$.authorPenName',
      bookList: '$.data.lists[*]',
      bookUrl: `${base}/book/{{$.id}}.html`,
      coverUrl: '$.coverImg##-.*',
      intro: '$.introduction',
      lastChapter: '$.lastUpdateChapterName',
      name: '$.bookName@put:{book:id}',
      wordCount: '$.wordCount',
      checkKeyWord: '我的',
    },
    ruleExplore: {
      author: '$.authorPenName',
      bookList: '$.data',
      bookUrl: `${base}/book/{{$.id}}.html`,
      coverUrl: '$.coverImg##\\?.*',
      intro: '$.introduction',
      kind: '$.categoryName',
      lastChapter: '$.lastUpdateChapterName',
      name: '$.bookName@put:{book:id}',
    },
    ruleBookInfo: {
      author: 'meta[property="og:title"]@content##^.*》|著-.*##',
      coverUrl: '@css:#bookCover img@src',
      intro: 'meta[property="og:description"]@content',
      name: '@css:.Info.Sign h1 a@text',
      tocUrl: 'dt.read a@href',
    },
    ruleToc: {
      chapterList: '@css:dl.Volume>dd>a',
      chapterName: '@css:span.ellipsis@text',
      chapterUrl: `href##^/chapter/##${base}/chapter/##`,
    },
    ruleContent: {
      content: 'id.Context@tag.article@html',
      imageStyle: 'FULL',
      themeAware: 'False',
    },
    header: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 10; PCT-AL10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/98.0.4758.101 Mobile Safari/537.36',
    },
  };
}

test('17K #7 目录与正文规则修复：离线四链通过', async (t) => {
  let base = '';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);
    let file = '';
    if (pathname === '/api/search') file = 'search.json';
    else if (pathname === '/api/rank') file = 'discovery.json';
    else if (/^\/book\/\d+\.html$/.test(pathname)) file = 'detail.html';
    else if (/^\/list\/\d+\.html$/.test(pathname)) file = 'toc.html';
    else if (/^\/chapter\/\d+\/\d+\.html$/.test(pathname)) file = 'content.html';
    if (!file) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const contentType = file.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8';
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(fs.readFileSync(path.join(FIXTURES, file)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  base = `http://127.0.0.1:${server.address().port}`;

  const result = await checkSource(fixtureSource(base), { timeoutMs: 12000 });
  if (!result.all_four_pass) console.error('DIAG', JSON.stringify({ stage_matrix: result.stage_matrix, log: result.log }, null, 2));
  assert.equal(result.all_four_pass, true, JSON.stringify(result.failed_reasons));
  assert.equal(result.disposition, 'ENABLE');
  assert.equal(result.stage_matrix.search.status, 'passed');
  assert.equal(result.stage_matrix.discovery.status, 'passed');
  assert.equal(result.stage_matrix.info.status, 'passed');
  assert.equal(result.stage_matrix.toc.status, 'passed');
  assert.equal(result.stage_matrix.content.status, 'passed');
});

test('17K #7 旧 volumes 目录接口失效，新声明式规则命中 PC 目录页章节', () => {
  const html = fs.readFileSync(path.join(FIXTURES, 'toc.html'), 'utf8');
  const sel = selectElements('@css:dl.Volume>dd>a', html, 'https://www.17k.com/list/3377676.html');
  assert.equal(sel.needsJs, false);
  assert.ok(sel.hits >= 100);
});
