'use strict';
/** 服务端分页/筛选/分面与 Phase 5 前端过滤口径的等价回归。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server');
const { LibraryStore } = require('../../db/store');

// === 旧前端 library.js 的过滤逻辑（等价参照 oracle，逐字保留） ===
function splitTags(s) { return String(s || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean); }
function dueCutoff(d) { return Date.now() - d * 86400000; }
function isDue(item, d) { return item.last_validated_at === null || Date.parse(item.last_validated_at) < dueCutoff(d); }
function matchCol(item, col, key) {
  if (key === 'all') return true;
  const tags = splitTags(item.group_name);
  if (col === 'status') {
    if (key === 'success') return item.successful === true && !item.diagnostic;
    if (key === 'baseline') return item.successful === true;
    if (key === 'confirmed') return item.success_basis === 'local_four_pass';
    if (key === 'diagnostic') return item.successful === true && Boolean(item.diagnostic);
    if (key === 'fail') return item.successful !== true;
    if (key === 'null') return item.last_validated_at === null;
    if (key === 'audit') return tags.some((t) => t.startsWith('审核:'));
    if (key === 'ungrouped') return !tags.some((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
    return isDue(item, Number(key.slice(3)));
  }
  if (col === 'group') {
    if (key === '__empty__') return !tags.some((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
    return tags.includes(key);
  }
  if (col === 'auto') return tags.includes(key);
  if (col === 'type') return String(item.type_label || '') === key;
  return true;
}
function matchSearch(item, q) {
  if (!q) return true;
  return [item.name, item.url, item.group_name, item.id, item.error_label].some((v) => String(v ?? '').toLowerCase().includes(q));
}
function oldFiltered(items, filters, ignoreCol = null) {
  const q = String(filters.search || '').trim().toLowerCase();
  return items.filter((x) => ['status', 'group', 'type', 'auto'].every((col) => col === ignoreCol || matchCol(x, col, filters[col])) && matchSearch(x, q));
}
function oldDistinctOptions(items, filters, col) {
  const counts = new Map();
  for (const x of oldFiltered(items, filters, col)) {
    if (col === 'group') {
      const u = splitTags(x.group_name).filter((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
      for (const t of (u.length ? u : ['__empty__'])) counts.set(t, (counts.get(t) || 0) + 1);
    } else {
      const k = String(x.type_label || '') || '__empty__';
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return [...counts.entries()].map(([key, count]) => ({
    key,
    label: col === 'group' ? (key === '__empty__' ? '（空分组）' : key) : (key === '__empty__' ? '（未知类型）' : key),
    count,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh'));
}

let server, base, store;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ku-pagination-'));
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

async function get(p) {
  const r = await fetch(base + p);
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  return { json: JSON.parse(buf.toString('utf8')), bytes: buf.length };
}

const ALL_FILTERS = { status: 'all', group: 'all', type: 'all', auto: 'all', search: '' };

test('旧无分页接口保持全量返回（向后兼容）', async () => {
  const { json } = await get('/api/library');
  assert.equal(json.data.items.length, 1768);
  assert.equal(json.data.pagination, undefined);
  assert.equal(json.data.facets, undefined);
});

test('分页响应体显著小于全量响应且分页元数据正确', async () => {
  const full = await get('/api/library');
  const paged = await get('/api/library?page=1&pageSize=50');
  assert.equal(paged.json.data.items.length, 50);
  assert.deepEqual(paged.json.data.pagination, { page: 1, page_size: 50, total: 1768, pages: 36 });
  assert.ok(paged.bytes < full.bytes / 8, `paged=${paged.bytes}, full=${full.bytes}`);
  const last = await get('/api/library?page=99&pageSize=50');
  assert.equal(last.json.data.pagination.page, 36);
  assert.equal(last.json.data.items.length, 18);
});

test('全部 status 筛选项与旧前端过滤逐条等价', async () => {
  const oracle = (await get('/api/library')).json.data.items;
  const keys = ['all', 'success', 'baseline', 'confirmed', 'diagnostic', 'fail', 'null', 'due3', 'due7', 'due30', 'audit', 'ungrouped'];
  for (const status of keys) {
    const filters = { ...ALL_FILTERS, status };
    const expected = oldFiltered(oracle, filters).map((x) => x.id);
    const { json } = await get('/api/library?page=1&pageSize=500&status=' + encodeURIComponent(status));
    assert.deepEqual(json.data.items.map((x) => x.id), expected.slice(0, 500), `status=${status} items`);
    assert.equal(json.data.pagination.total, expected.length, `status=${status} total`);
    const ids = await get('/api/library/ids?status=' + encodeURIComponent(status));
    assert.deepEqual(ids.json.data.ids, expected, `status=${status} ids`);
  }
});

test('group / type / auto / search 与组合筛选逐条等价', async () => {
  const oracle = (await get('/api/library')).json.data.items;
  const cases = [
    { group: '正版书城' },
    { group: '__empty__' },
    { type: '0' },
    { auto: '未通过:反爬拦截' },
    { search: '书' },
    { search: 'CF_CHALLENGE' },
    { status: 'success', group: '综合书源' },
    { status: 'fail', auto: '未通过:搜索失效' },
    { status: 'diagnostic', search: 'a' },
  ];
  for (const c of cases) {
    const filters = { ...ALL_FILTERS, ...c };
    const expected = oldFiltered(oracle, filters);
    const qs = new URLSearchParams({ ...filters, page: '1', pageSize: '500' });
    const { json } = await get('/api/library?' + qs);
    assert.deepEqual(json.data.items.map((x) => x.id), expected.slice(0, 500).map((x) => x.id), JSON.stringify(c));
    assert.equal(json.data.pagination.total, expected.length, JSON.stringify(c));
    const idQs = new URLSearchParams(filters);
    const ids = await get('/api/library/ids?' + idQs);
    assert.deepEqual(ids.json.data.ids, expected.map((x) => x.id), JSON.stringify(c));
  }
});

test('分面计数与旧前端 filterCount / distinctOptions / 侧栏 quick 等价', async () => {
  const oracle = (await get('/api/library')).json.data.items;
  const groups = (await get('/api/library/groups')).json.data.groups;
  const stats = (await get('/api/library/stats')).json.data.stats;
  const filters = { ...ALL_FILTERS, status: 'success', search: '书' };
  const { json } = await get('/api/library?' + new URLSearchParams({ ...filters, page: '1', pageSize: '50' }));
  const facets = json.data.facets;
  assert.equal(facets.filtered_total, oldFiltered(oracle, filters).length);
  for (const col of ['group', 'type', 'auto']) {
    const base = oldFiltered(oracle, filters, col);
    const expected = [
      { key: 'all', label: '全部', count: base.length },
      ...oldDistinctOptions(oracle, filters, col).map((o) => ({ ...o, count: base.filter((x) => matchCol(x, col, o.key)).length })),
    ];
    assert.deepEqual(facets.options[col], expected, `facets.${col}`);
  }
  const statusKeys = ['all', 'success', 'baseline', 'confirmed', 'diagnostic', 'fail', 'null', 'due3', 'due7', 'due30', 'audit', 'ungrouped'];
  for (const key of statusKeys) {
    const base = oldFiltered(oracle, filters, 'status');
    assert.equal(facets.options.status.find((o) => o.key === key).count, base.filter((x) => matchCol(x, 'status', key)).length, `facets.status.${key}`);
  }
  assert.deepEqual(facets.quick, {
    all: stats.total,
    success: stats.successful - stats.successful_diagnostic,
    confirmed: stats.successful_local,
    diagnostic: stats.successful_diagnostic,
    due3: oracle.filter((x) => isDue(x, 3)).length,
    audit: oracle.filter((x) => splitTags(x.group_name).some((t) => t.startsWith('审核:'))).length,
    ungrouped: groups.ungrouped,
  });
});

test('排序模式与旧 store.list 一致', async () => {
  for (const sort of ['manual', 'name', 'success', 'checked', 'id', 'updated']) {
    const expected = store.list({ sort }).map((x) => x.id);
    const { json } = await get('/api/library?page=1&pageSize=500&sort=' + sort);
    assert.deepEqual(json.data.items.map((x) => x.id), expected.slice(0, 500), `sort=${sort}`);
    const ids = await get('/api/library/ids?sort=' + sort);
    assert.deepEqual(ids.json.data.ids, expected, `ids sort=${sort}`);
  }
});

test('调试台选项接口返回全量简表', async () => {
  const { json } = await get('/api/library/options');
  assert.equal(json.data.items.length, 1768);
  assert.deepEqual(json.data.items.map((x) => x.id), store.list({ sort: 'manual' }).map((x) => x.id));
  assert.equal(typeof json.data.items[0].successful, 'boolean');
});

test('数据版本号记忆化：重复查询命中缓存，写操作提交后自动失效', async () => {
  const before = (await get('/api/library?page=1&pageSize=5&sort=id')).json;
  const again = (await get('/api/library?page=1&pageSize=5&sort=id')).json;
  assert.deepEqual(again.data.items.map((x) => x.id), before.data.items.map((x) => x.id));
  const firstId = before.data.items[0].id;
  const v0 = store.dataVersion();
  store.updateGroup(firstId, '缓存失效验证组');
  assert.ok(store.dataVersion() > v0, '写事务提交后数据版本号应递增');
  const after = (await get('/api/library?page=1&pageSize=5&sort=id')).json;
  const row = after.data.items.find((x) => x.id === firstId);
  assert.ok(String(row.group_name || '').includes('缓存失效验证组'), '写后查询应反映最新数据（缓存已失效）');
  store.updateGroup(firstId, '');
});

test('分页缓存：翻页复用过滤结果且数据正确，筛选变化复用 scoped 结果', async () => {
  const p1 = await get('/api/library?page=1&pageSize=50&sort=id');
  const p2 = await get('/api/library?page=2&pageSize=50&sort=id');
  assert.equal(p2.json.data.items.length, 50);
  assert.equal(p2.json.data.pagination.page, 2);
  assert.equal(p2.json.data.pagination.total, p1.json.data.pagination.total);
  // 两页 id 不重叠
  const ids1 = new Set(p1.json.data.items.map((x) => x.id));
  assert.ok(p2.json.data.items.every((x) => !ids1.has(x.id)), '翻页结果不应与上一页重复');
  // 筛选切换后 total 变化但 items 符合筛选
  const f = await get('/api/library?page=1&pageSize=50&sort=id&status=baseline');
  assert.ok(f.json.data.items.every((x) => x.successful === true));
  assert.ok(f.json.data.pagination.total <= p1.json.data.pagination.total);
});

test('前端 api() 统一走 /api/v1 并解包统一信封', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'utils.js'), 'utf8');
  assert.match(src, /\/api\/v1\//);
  assert.match(src, /envelope\.data/);
});
