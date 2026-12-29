'use strict';
/** UI 回归：本地时区展示、表格宽度自适应、运维面板 Schema 字段 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PUBLIC = path.join(__dirname, '..', 'public');

test('前端时间按本地时区展示，与运维面板保持一致', async () => {
  const { fmt, fmtShort } = await import(pathToFileURL(path.join(PUBLIC, 'js', 'utils.js')).href);
  for (const iso of ['2026-12-28T07:27:42.933Z', '2026-12-28T15:16:09.276Z']) {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    const expected = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    assert.equal(fmt(iso), expected);
    assert.equal(fmtShort(iso), expected.slice(5, 16));
  }
  assert.equal(fmt(null), '—');
  assert.equal(fmtShort(''), '—');
});

test('表格宽度随列宽之和自适应，不硬性拉宽到 1300px', () => {
  const lib = fs.readFileSync(path.join(PUBLIC, 'js', 'library.js'), 'utf8');
  assert.ok(!lib.includes('Math.max(1300'), '不应强制 1300px 最小宽度导致操作列被裁');
  assert.match(lib, /Math\.max\(1024, COLS\.reduce/);
});

test('修复弹窗提供多候选选择与并发按钮互斥', () => {
  const lib = fs.readFileSync(path.join(PUBLIC, 'js', 'library.js'), 'utf8');
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  assert.match(lib, /data-repair-key/);
  assert.match(lib, /syncRowActionButtons/);
  assert.match(html, /id="repair-modal"/);
  assert.ok(!html.includes('id="repair-open-editor"'), '候选选择已改为每个策略卡片自带按钮');
  assert.match(css, /\.repair-cand/);
});

test('运维面板读取 schema_version 且幂等日期按本地时区', () => {
  const ops = fs.readFileSync(path.join(PUBLIC, 'js', 'ops.js'), 'utf8');
  assert.match(ops, /meta\.schema\?\.schema_version/);
  assert.ok(!ops.includes('toISOString().slice(0, 10)'), '幂等键日期不应使用 UTC 日期');
});

test('M2 候选纵向对比：拖拽不持久化、库删除二次确认且保护成功源、字段复制自动校验', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const cand = fs.readFileSync(path.join(PUBLIC, 'js', 'candidates.js'), 'utf8');
  const editor = fs.readFileSync(path.join(PUBLIC, 'js', 'editor.js'), 'utf8');
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  assert.match(html, /id="s2-candidates-card"/);
  assert.match(html, /id="s2-candidates"/);
  assert.match(cand, /data-act="db-delete"/);
  assert.match(cand, /window\.confirm\(msg\)/);
  assert.match(cand, /受保护的已校验成功源，不可从本入口删除/);
  assert.match(cand, /data-act="copy-field"/);
  assert.match(cand, /\/api\/extract\/retry/);
  assert.match(cand, /candidate-drafts/);
  assert.ok(!cand.includes('localStorage'), '拖拽排序仅本次展示顺序，不持久化');
  assert.match(editor, /candidateUI\.loadCandidates/);
  assert.match(css, /\.cand-card/);
});
