'use strict';
/** 记忆化缓存版本失效回归：写入后旧版本条目必须被清理，避免内存随写次数增长。 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, memoCacheSize } = require('../server');
const { LibraryStore } = require('../../db/store');

let server, base, store;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ku-memo-cache-'));
  const dbPath = path.join(dir, 'library.sqlite');
  fs.copyFileSync(path.join(__dirname, '../../db/data/library.sqlite'), dbPath);
  store = new LibraryStore(dbPath, { autoBackup: false });
  server = createServer(store, { logger: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  if (store) store.close();
});

async function getJson(p) {
  const r = await fetch(base + p);
  assert.equal(r.status, 200);
  return r.json();
}

async function postJson(p, body) {
  const r = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() };
}

test('写入触发版本递增后，旧版本列表缓存条目被清理且列表结果正确', async () => {
  const first = await getJson('/api/library?page=1&pageSize=50');
  assert.equal(first.data.items.length, 50);
  const baseline = memoCacheSize(store);
  assert.ok(baseline > 0 && baseline <= 10, `首次读取后缓存条目数应有限，实际 ${baseline}`);

  for (let i = 0; i < 12; i++) {
    const rep = await postJson('/api/library/reorder', { ordered_ids: [1, 2] });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.data.items, undefined, 'reorder 不再回传全量书源列表');
    const list = await getJson('/api/library?page=1&pageSize=50');
    assert.equal(list.data.items.length, 50);
    const size = memoCacheSize(store);
    assert.ok(size <= 10, `第 ${i + 1} 轮写后旧版本缓存应已清理，实际条目数 ${size}`);
  }
});
