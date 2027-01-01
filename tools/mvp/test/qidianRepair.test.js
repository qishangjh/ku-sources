'use strict';

/**
 * 起点中文（#77）修复回归：
 * - 发现：majax 榜单接口需要 csrfToken，改为移动端 SSR 榜单页（8 个榜单）声明式提取
 * - 搜索：旧哈希类名失效，改为结构化选择器，bookUrl 由 /chapter/{bid}/0/ 映射到 /book/{bid}/
 * - 详情：取 og:novel:* 与 detail__summary__content，目录地址取 #details-menu
 * - 目录：改用 /book/{bid}/catalog/ 页（全量章节，声明式）
 * - 正文：章节页 vite-plugin-ssr_pageContext JSON 的 chapterInfo.content（@js）
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { evaluateRule, selectElements } = require('../src/rules');
const { runJsAsync } = require('../src/jsSandbox');

const FIXTURES = path.join(__dirname, 'fixtures', 'qidian');
const SEED_DB = path.join(__dirname, '..', '..', 'db', 'data', 'library.sqlite');

function loadQidianSource() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qidian-fix-'));
  const copy = path.join(tmp, 'library.sqlite');
  fs.copyFileSync(SEED_DB, copy);
  const db = new DatabaseSync(copy, { readOnly: true });
  try {
    const row = db.prepare('select id, name, url, type, identity_key, source_json from book_sources where id = 77').get();
    return row ? { row, source: JSON.parse(row.source_json) } : null;
  } finally {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('起点 #77：种子库记录与规则形态（SSR 榜单、声明式目录、脚本正文）', () => {
  const data = loadQidianSource();
  assert.ok(data, '种子库应存在 #77');
  const { row, source } = data;
  assert.equal(row.identity_key, 'https://m.qidian.com|0');
  assert.equal(source.bookSourceUrl, 'https://m.qidian.com');
  assert.equal(source.enabledExplore, true);

  const explore = JSON.parse(source.exploreUrl);
  assert.equal(explore.length, 8);
  for (const item of explore) {
    assert.match(item.url, /^https:\/\/m\.qidian\.com\/rank\/[a-z]+\/$/);
    assert.ok(!/majax|cookie\.getKey|_csrfToken/.test(item.url), '发现地址不应依赖 majax/csrfToken');
  }
  assert.equal(source.ruleExplore.bookList, 'div.y-list__item');
  assert.equal(source.ruleToc.chapterList, 'div.y-list__item@tag.a');
  assert.match(source.ruleBookInfo.tocUrl, /detail__chapters-catalog@href/);
  assert.match(source.ruleSearch.bookUrl, /chapter/);
  assert.match(source.ruleContent.content, /vite-plugin-ssr_pageContext/);
});

test('起点搜索：结构化字段与 bookUrl 映射', () => {
  const { source } = loadQidianSource();
  const html = fs.readFileSync(path.join(FIXTURES, 'search-item.html'), 'utf8');
  const base = 'https://m.qidian.com/soushu/x.html?pageNum=1';
  const val = (expr) => evaluateRule(expr, html, base).value;
  assert.equal(val(source.ruleSearch.name), '天才学霸？我只是天生爱学习');
  assert.equal(val(source.ruleSearch.author), '模拟空心菜');
  assert.equal(val(source.ruleSearch.bookUrl), 'https://m.qidian.com/book/1043535863/');
  assert.equal(val(source.ruleSearch.coverUrl), 'https://bookcover.yuewen.com/qdbimg/349573/1043535863/180');
  assert.equal(val(source.ruleSearch.kind), '都市');
  assert.equal(val(source.ruleSearch.wordCount), '127.65万字');
  assert.match(val(source.ruleSearch.intro), /听劝后，我成了顶级学霸/);
});

test('起点发现：SSR 榜单页字段', () => {
  const { source } = loadQidianSource();
  const html = fs.readFileSync(path.join(FIXTURES, 'rank-item.html'), 'utf8');
  const base = 'https://m.qidian.com/rank/yuepiao/';
  const val = (expr) => evaluateRule(expr, html, base).value;
  assert.equal(val(source.ruleExplore.name), '玄鉴仙族');
  assert.equal(val(source.ruleExplore.author), '季越人');
  assert.equal(val(source.ruleExplore.kind), '仙侠');
  assert.equal(val(source.ruleExplore.wordCount), '675.4万字');
  assert.equal(val(source.ruleExplore.bookUrl), 'https://m.qidian.com/book/1035420986/');
  assert.equal(val(source.ruleExplore.coverUrl), 'https://bookcover.yuewen.com/qdbimg/349573/1035420986/180');
  assert.match(val(source.ruleExplore.intro), /陆江仙熬夜猝死/);
});

test('起点详情：og:novel 元信息与目录地址', () => {
  const { source } = loadQidianSource();
  const html = fs.readFileSync(path.join(FIXTURES, 'detail.html'), 'utf8');
  const base = 'https://m.qidian.com/book/1035420986/';
  const val = (expr) => evaluateRule(expr, html, base).value;
  assert.equal(val(source.ruleBookInfo.name), '玄鉴仙族');
  assert.equal(val(source.ruleBookInfo.author), '季越人');
  assert.equal(val(source.ruleBookInfo.kind), '修真文明');
  assert.equal(val(source.ruleBookInfo.lastChapter), '第一千六百八十七章 座前（1+1/2）（节日快乐）');
  assert.match(val(source.ruleBookInfo.intro), /陆江仙熬夜猝死/);
  assert.equal(val(source.ruleBookInfo.tocUrl), 'https://m.qidian.com/book/1035420986/catalog/');
  assert.equal(val(source.ruleBookInfo.coverUrl), 'https://bookcover.yuewen.com/qdbimg/349573/1035420986/180');
});

test('起点目录：catalog 页章节列表', () => {
  const { source } = loadQidianSource();
  const html = fs.readFileSync(path.join(FIXTURES, 'catalog.html'), 'utf8');
  const base = 'https://m.qidian.com/book/1035420986/catalog/';
  const sel = selectElements(source.ruleToc.chapterList, html, base);
  assert.ok(sel.hits > 50, `应命中大量章节，实际 ${sel.hits}`);
  const row = sel.$.html(sel.elements.eq(0));
  assert.equal(evaluateRule(source.ruleToc.chapterName, row, base).value, '感谢大佬们');
  assert.equal(evaluateRule(source.ruleToc.chapterUrl, row, base).value, 'https://m.qidian.com/chapter/1035420986/753321428/');
});

test('起点正文：从 vite-plugin-ssr_pageContext 提取 chapterInfo.content（Node html 与 Legado result 两种入参）', async () => {
  const { source } = loadQidianSource();
  const html = fs.readFileSync(path.join(FIXTURES, 'chapter.html'), 'utf8');
  const code = source.ruleContent.content.split('@js:').slice(1).join('@js:');
  const viaHtml = await runJsAsync(code, { scriptProbe: true, html, baseUrl: 'https://m.qidian.com/chapter/1/1/', timeoutMs: 4000 });
  assert.equal(viaHtml.ok, true, String(viaHtml.errorKind));
  assert.match(viaHtml.value, /时值2010年炎夏/);
  const viaResult = await runJsAsync(code, { scriptProbe: true, html: '', result: html, baseUrl: 'https://m.qidian.com/chapter/1/1/', timeoutMs: 4000 });
  assert.equal(viaResult.ok, true, String(viaResult.errorKind));
  assert.match(viaResult.value, /时值2010年炎夏/);
});
