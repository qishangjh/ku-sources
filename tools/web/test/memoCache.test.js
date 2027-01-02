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

test('单行更新走增量补丁：不重跑全表查询且列表/分组统计反映最新数据', async () => {
  const first = await getJson('/api/library?page=1&pageSize=20');
  const id = first.data.items[0].id;
  let calls = 0;
  const orig = store.listForFilter.bind(store);
  store.listForFilter = (...args) => { calls += 1; return orig(...args); };
  try {
    const before = await getJson('/api/library?page=1&pageSize=20');
    assert.equal(before.data.items.length, 20);
    assert.equal(calls, 0, '命中缓存不应重新查询全表');

    store.updateGroup(id, '增量补丁组');
    const after = await getJson('/api/library?page=1&pageSize=20');
    assert.equal(calls, 0, '单行更新后应走增量补丁，不重新全表查询');
    const row = after.data.items.find((x) => x.id === id);
    assert.ok(String(row.group_name || '').includes('增量补丁组'), '补丁后的列表应包含最新分组');
    assert.ok(after.data.groups.groups.some((g) => g.name === '增量补丁组'), '分组统计应同步更新');
    assert.ok(after.data.facets.options.group.some((o) => o.key === '增量补丁组'), '分面计数应同步更新');
    assert.ok(memoCacheSize(store) <= 10, '补丁后缓存条目数应保持有限');

    // 重排属于整体失效变化：仍应正确返回新顺序
    const vBefore = store.dataVersion();
    store.reorder([id, first.data.items[1].id]);
    assert.ok(store.dataVersion() > vBefore);
    const reordered = await getJson('/api/library?page=1&pageSize=20');
    assert.equal(reordered.data.items.length, 20);
  } finally {
    store.listForFilter = orig;
    store.updateGroup(id, '');
  }
});
