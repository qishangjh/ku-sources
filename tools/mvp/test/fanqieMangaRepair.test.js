'use strict';

/**
 * 番茄漫画（#673）正文修复回归：
 * 原实现只走 CM 通道（novelfm-hl.snssdk.com / playerapi/full/mget），上游已返回 HTTP 200 空 body，
 * 导致 ruleContent 抛「该章节暂无图片」。修复为优先走番茄阅读 DH 通道（reader/content/v1 返回 picInfos），
 * CM 通道仅作回退。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');

const SEED_DB = path.join(__dirname, '..', '..', 'db', 'data', 'library.sqlite');

function loadMangaRow() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-manga-'));
  const copy = path.join(tmp, 'library.sqlite');
  fs.copyFileSync(SEED_DB, copy);
  const db = new DatabaseSync(copy, { readOnly: true });
  try {
    return db.prepare('select id, name, url, type, identity_key, source_json from book_sources where id = 673').get() || null;
  } finally {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function loadLib(source) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(source.jsLib, ctx, { timeout: 2000 });
  return ctx;
}

test('番茄漫画 #673：种子库记录保留身份，jsLib 完整且含 DH 正文通道', () => {
  const row = loadMangaRow();
  assert.ok(row, '种子库应存在 #673');
  assert.equal(row.identity_key, 'https://fanqienovel.com##漫画版|2');
  assert.equal(row.type, 2);
  const source = JSON.parse(row.source_json);
  assert.equal(source.bookSourceType, 2);
  assert.ok(source.jsLib.includes('function FQ_dhGet('), '应包含 DH 正文解密函数');
  assert.ok(source.jsLib.includes('function FQ_hget('), '应包含 DH 通道 GET 辅助函数');
  assert.ok(source.jsLib.includes('FQ_DHP'), '应包含 DH 通道素数常量');
  assert.ok(source.jsLib.includes('reader/content/v1'), '应包含阅读正文接口地址');
  assert.ok(source.jsLib.includes('function FQ_mgDhPics('), '应包含 picInfos 解析');
  assert.ok(!source.jsLib.includes('***'), 'jsLib 不应含脱敏占位');
  assert.ok(source.jsLib.split('\n').length >= 20, 'jsLib 应保留换行');
  assert.ok(/@js:[\s\S]*FQ_mgHtmlQuiet/.test(source.ruleContent.content), '正文规则应调用 FQ_mgHtmlQuiet');
});

test('番茄漫画：正文优先 DH 出图，DH 失败时回退 CM，均失败返回空串', () => {
  const row = loadMangaRow();
  const source = JSON.parse(row.source_json);
  const ctx = loadLib(source);

  // DH 正常：返回 picInfos 图片，且不触碰 CM
  ctx.FQ_ensure = () => [{ d: 'dev1', i: 'iid1' }];
  ctx.FQ_dhGet = () => JSON.stringify({
    itemId: 1,
    picInfos: [
      { picUrl: 'https://p1.example/1.jpg?sign=a&expires=1' },
      { picUrl: 'https://p2.example/2.jpg' },
      { picUrl: '' },
    ],
  });
  ctx.FQ_cmGet = () => { throw new Error('DH 可用时不应调用 CM'); };
  const html = ctx.FQ_mgHtmlQuiet(null, null, '7113804239352105991', '7117470777699959332');
  assert.equal(html, '<img src="https://p1.example/1.jpg?sign=a&expires=1"><img src="https://p2.example/2.jpg">');

  // DH 失败：回退 CM
  ctx.FQ_dhGet = () => { throw new Error('dh down'); };
  ctx.FQ_cmGet = () => ({ '7117470777699959332': 'cm-raw' });
  ctx.FQ_mgPics = () => ['https://p3.example/3.jpg'];
  const fallback = ctx.FQ_mgHtmlQuiet(null, null, '7113804239352105991', '7117470777699959332');
  assert.equal(fallback, '<img src="https://p3.example/3.jpg">');

  // 两条通道都失败：安静返回空串（由 ruleContent 抛「该章节暂无图片」）
  ctx.FQ_cmGet = () => ({});
  assert.equal(ctx.FQ_mgHtmlQuiet(null, null, '7113804239352105991', '7117470777699959332'), '');
});

test('番茄漫画：FQ_mgDhPics 解析 picInfos 并去重、FQ_mgImgs 生成 img 标签', () => {
  const row = loadMangaRow();
  const ctx = loadLib(JSON.parse(row.source_json));
  const pics = ctx.FQ_mgDhPics(JSON.stringify({
    itemId: 9,
    picInfos: [
      { picUrl: 'https://p1.example/a.jpg?x=1&y=2' },
      { picUrl: 'https://p1.example/a.jpg?x=1&y=2' },
      { picUrl: '' },
      { picUrl: 'https://p2.example/b.jpg' },
    ],
  }));
  assert.deepEqual(Array.from(pics), ['https://p1.example/a.jpg?x=1&y=2', 'https://p2.example/b.jpg']);
  assert.equal(
    ctx.FQ_mgImgs(['https://p1.example/a.jpg', 'relative.jpg']),
    '<img src="https://p1.example/a.jpg"><img src="https://p3-novel.byteimg.com/origin/relative.jpg">',
  );
  assert.equal(ctx.FQ_mgHtmlQuiet.toString().indexOf('FQ_dhGet') < ctx.FQ_mgHtmlQuiet.toString().indexOf('FQ_cmGet'), true,
    'FQ_mgHtmlQuiet 应先尝试 DH 再回退 CM');
});
