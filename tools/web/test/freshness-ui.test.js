'use strict';
/** TASK-B：校验新鲜度提示与单条刷新闭环回归 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../../db/store');
const { createServer } = require('../server');

const PUBLIC = path.join(__dirname, '..', 'public');
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) => new Promise((resolve) => server.close(resolve));
async function post(port, pathname, body) {
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: resp.status, data: await resp.json() };
}

test('前端已实现新鲜度分级提示与单条刷新入口', () => {
  const utils = fs.readFileSync(path.join(PUBLIC, 'js', 'utils.js'), 'utf-8');
  const lib = fs.readFileSync(path.join(PUBLIC, 'js', 'library.js'), 'utf-8');
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf-8');
  assert.match(utils, /export function freshnessOf/);
  assert.match(utils, /rules_changed/);
  assert.match(lib, /规则已变更/);
  assert.match(lib, /校验过期/);
  assert.match(lib, /recheck-btn/);
  assert.match(lib, /refreshLib\(\)/);
  assert.match(css, /\.fresh-tag/);
});

test('单条重新校验与 due 筛选闭合新鲜度状态', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-fresh-'));
  const site = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body><form action="/s"><input name="q"></form></body></html>');
  });
  const sitePort = await listen(site);
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'), { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const port = await listen(web);
  t.after(async () => {
    await closeServer(web); await closeServer(site); store.close?.();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const source = {
    bookSourceName: '新鲜度测试源', bookSourceUrl: `http://127.0.0.1:${sitePort}`, bookSourceType: 0,
    searchUrl: `http://127.0.0.1:${sitePort}/s?q={{key}}`,
  };
  const imp = await post(port, '/api/library/import', { mode: 'source', source });
  assert.equal(imp.status, 200);
  const id = imp.data.data.item.id;

  const before = await fetch(`http://127.0.0.1:${port}/api/library?days=3`).then((r) => r.json());
  const row = before.data.items.find((x) => x.id === id);
  assert.equal(row.error_type, 'UNVALIDATED');

  const checked = await post(port, '/api/library/validate', { scope: 'selected', ids: [id], workers: 1 });
  assert.equal(checked.status, 200);
  const after = await fetch(`http://127.0.0.1:${port}/api/library?days=3`).then((r) => r.json());
  const row2 = after.data.items.find((x) => x.id === id);
  assert.ok(row2.last_checked_at, '单条重新校验后应记录 last_checked_at');
  assert.notEqual(row2.error_type, 'UNVALIDATED');
});
