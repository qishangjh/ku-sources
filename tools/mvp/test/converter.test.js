'use strict';
/** Phase 3：Legado ↔ 异次元字段映射纯函数（幂等、保留 @Header:{}、仅限图源） */
const test = require('node:test');
const assert = require('node:assert/strict');
const { convertSource, detectFormat, legadoToYiciyuan, yiciyuanToLegado } = require('../src/converter');

const legado = {
  bookSourceName: '漫画站', bookSourceUrl: 'https://m.example.com', bookSourceType: 2,
  enabled: true, header: 'User-Agent: TestUA\nReferer: https://m.example.com/',
  searchUrl: 'https://m.example.com/search?q={{key}}&p={{page}}',
  exploreUrl: 'https://m.example.com/list?page={{page}}',
  ruleSearch: { bookList: '@css:.comic-item', name: 'a@text', bookUrl: 'a@href', coverUrl: 'img@src' },
  ruleBookInfo: { name: 'h1@text', intro: '.intro@text', tocUrl: '@css:a.toc@href' },
  ruleToc: { chapterList: '.chapter a', chapterName: 'text', chapterUrl: 'href' },
  ruleContent: { content: '.images img@src' },
};

test('Legado → 异次元：字段/占位符/规则前缀映射，保留 @Header:{} 与 header', () => {
  const r = convertSource(legado);
  assert.equal(r.success, true);
  assert.equal(r.fromFormat, 'legado');
  assert.equal(r.toFormat, 'yiciyuan');
  const y = r.result;
  assert.equal(y.ruleSearchUrl, 'https://m.example.com/search?q=searchKey&p=searchPage');
  assert.equal(y.ruleFindUrl, 'https://m.example.com/list?page=searchPage');
  assert.equal(y.ruleSearchList, '.comic-item');
  assert.equal(y.ruleSearchNoteUrl, 'a@href');
  assert.equal(y.httpUserAgent, 'TestUA');
  assert.equal(y.header, legado.header);

  const withHeader = { ...legado, ruleSearch: { ...legado.ruleSearch, bookList: '@css:.list@Header:{"Referer":"https://x.com"}' } };
  const y2 = legadoToYiciyuan(withHeader);
  assert.equal(y2.ruleSearchList, '.list@Header:{"Referer":"https://x.com"}', '保留 @Header:{} 后缀');
});

test('POST 搜索地址双向转换', () => {
  const post = { ...legado, searchUrl: 'https://m.example.com/api,{"method":"POST","body":"kw={{key}}&p={{page+1}}"}' };
  const y = legadoToYiciyuan(post);
  assert.equal(y.ruleSearchUrl, 'https://m.example.com/api@post->kw=searchKey&p=searchPage+1');
  const back = yiciyuanToLegado(y);
  assert.match(back.searchUrl, /"method":"POST"/);
  assert.match(back.searchUrl, /kw=\{\{key\}\}&p=\{\{page\+1\}\}/);
});

test('往返与同方向重复转换幂等', () => {
  const y1 = legadoToYiciyuan(legado);
  const y2 = legadoToYiciyuan(y1);
  assert.deepEqual(y1, y2, '已是异次元格式时重复转换不变');
  const l1 = yiciyuanToLegado(y1);
  const l2 = yiciyuanToLegado(l1);
  assert.deepEqual(l1, l2, '已是 Legado 格式时重复转换不变');
  assert.deepEqual(legadoToYiciyuan(l1), y1, '往返转换稳定');
  assert.equal(detectFormat(y1), 'yiciyuan');
  assert.equal(detectFormat(l1), 'legado');
});

test('非图源拒绝转换，不产生误导性结果', () => {
  const novel = { ...legado, bookSourceType: 0 };
  const r = convertSource(novel);
  assert.equal(r.success, false);
  assert.match(r.error, /仅支持图片/);
  assert.equal(convertSource({ foo: 1 }).success, false);
});
