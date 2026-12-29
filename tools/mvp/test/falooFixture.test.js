'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { extractFromHtml } = require('../src/extract');
const { evaluateRule } = require('../src/rules');
const { checkSource } = require('../src/check');

const FIX = path.join(__dirname, 'fixtures', 'faloo');
const read = (f, enc) => fs.readFileSync(path.join(FIX, f), enc);

test('飞卢离线 fixture：E1 onclick 搜索 + E2 GBK charset 选项', () => {
  const html = new TextDecoder('gb18030').decode(read('search.html'));
  const { draft, notes, charset, formMethod } = extractFromHtml(html, 'https://www.faloo.com/', { charset: 'gbk' });
  assert.equal(charset, 'gb18030');
  assert.equal(formMethod, 'ONCLICK');
  assert.match(draft.searchUrl, /^https:\/\/www\.faloo\.com\/search\?k=\{\{key\}\}/);
  assert.match(draft.searchUrl, /"charset": "gb18030"/);
  assert.ok(notes.some((n) => n.includes('onclick/脚本跳转')));
});

test('飞卢离线 fixture：E3 免费/VIP 目录合并 + E4 og:novel 详情回退', () => {
  const tocHtml = read('toc.html', 'utf-8');
  const detailHtml = read('detail.html', 'utf-8');
  const tocOut = extractFromHtml(tocHtml, 'https://www.faloo.com/catalog/1');
  assert.match(tocOut.draft.ruleToc.chapterList, /free-list li/);
  assert.match(tocOut.draft.ruleToc.chapterList, /vip-list li/);
  assert.equal(evaluateRule(tocOut.draft.ruleToc.chapterList, tocHtml, 'https://www.faloo.com/catalog/1').value.split('\n').length, 4);
  const detailOut = extractFromHtml(detailHtml, 'https://www.faloo.com/b/1');
  assert.equal(evaluateRule(detailOut.draft.ruleBookInfo.name, detailHtml, 'https://www.faloo.com/b/1').value, '飞卢测试书名一');
  assert.equal(evaluateRule(detailOut.draft.ruleBookInfo.author, detailHtml, 'https://www.faloo.com/b/1').value, '测试作者');
  assert.equal(evaluateRule(detailOut.draft.ruleBookInfo.lastChapter, detailHtml, 'https://www.faloo.com/b/1').value, '第3211章 终章');
});

test('飞卢离线 fixture：五列全链路校验（GBK 搜索 → 详情 → 免费+VIP 目录 → 正文）', async (t) => {
  const searchBuf = read('search.html');
  const detail = read('detail.html', 'utf-8');
  const toc = read('toc.html', 'utf-8');
  const content = read('content.html', 'utf-8');
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    if (p === '/search') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=gb18030' });
      return res.end(searchBuf);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(p === '/b/1' ? detail : p === '/catalog/1' ? toc : content);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const source = {
    bookSourceName: '飞卢离线回归源', bookSourceUrl: base, bookSourceType: 0, weight: 0, enabled: true,
    searchUrl: `${base}/search?k={{key}},${JSON.stringify({ charset: 'gb18030' })}`,
    ruleSearch: { bookList: '@css:.search-result li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: {
      name: '@css:meta[property="og:novel:book_name"]@attr(content)',
      author: '@css:meta[property="og:novel:author"]@attr(content)',
      tocUrl: '@css:a[href*="catalog"]@href',
    },
    ruleToc: { chapterList: '@css:.free-list li,.vip-list li', chapterName: 'text', chapterUrl: 'tag.a@href' },
    ruleContent: { content: '@css:#content@text' },
  };
  const r = await checkSource(source, { timeoutMs: 3000 });
  assert.equal(r.stage_matrix.search.status, 'passed');
  assert.match(r.stage_matrix.search.reason, /飞卢测试书名一/);
  assert.equal(r.stage_matrix.info.status, 'passed');
  assert.equal(r.stage_matrix.toc.status, 'passed');
  assert.equal(r.stage_matrix.content.status, 'passed');
  assert.equal(r.all_four_pass, true);
  assert.equal(r.disposition, 'ENABLE');
});
