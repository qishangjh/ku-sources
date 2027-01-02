'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-web-'));
process.env.EVIDENCE_STORE = path.join(tmp, 'evidence.json');
const { createServer } = require('../server');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function close(server) {
  return new Promise((resolve) => server.close(resolve));
}
async function post(port, pathname, body) {
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: resp.status, data: await resp.json() };
}

const HOME_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>测试书站</title></head><body>
  <form action="/s" method="get"><input name="keyword"></form>
  <ul class="book-list"><li><a href="/b/1">书一</a></li><li><a href="/b/2">书二</a></li><li><a href="/b/3">书三</a></li></ul>
</body></html>`;
const SEARCH_HTML = `<table><tbody>
  <tr><td class="idx">1</td><td><a href="/b/1">书一</a></td></tr>
  <tr><td class="idx">2</td><td><a href="/b/2">书二</a></td></tr>
</tbody></table>`;
const DETAIL_HTML = `<html><head><title>书一</title></head><body><h1 class="book-title">书一</h1><a href="/catalog/1">目录</a><div id="content">正文</div></body></html>`;
const TOC_HTML = `<table><tr itemprop="chapter"><td><a href="/c/1">第一章</a></td></tr><tr itemprop="chapter"><td><a href="/c/2">第二章</a></td></tr></table>`;
const CONTENT_HTML = `<html><body><div id="content">这里是第一章正文内容，用于验证正文规则命中。</div></body></html>`;

test('3 步向导端到端：提取 → 校验 → prompt → 证据登记（全本地 mock，无外网）', async (t) => {
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const web = createServer();
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); fs.rmSync(tmp, { recursive: true, force: true }); });

  const rootResp = await fetch(`http://127.0.0.1:${webPort}/`);
  assert.equal(rootResp.status, 200);
  assert.match(await rootResp.text(), /源库管理/);

  const base = `http://127.0.0.1:${sitePort}`;
  const extracted = await post(webPort, '/api/extract', { mode: 'url', url: base + '/' });
  assert.equal(extracted.status, 200);
  assert.equal(extracted.data.code, 0);
  assert.ok(extracted.data.notes.some((n) => n.includes('搜索表单')));
  const draft = extracted.data.source;
  // 将列表规则对齐本地 mock 结构（模拟用户在步骤 2 编辑草稿）
  draft.searchUrl = `${base}/s?keyword={{key}}`;
  draft.ruleSearch = { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' };
  draft.ruleBookInfo = { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' };
  draft.ruleToc = { chapterList: '@css:a[href]' };
  draft.ruleContent = { content: 'id.content@text' };

  const validated = await post(webPort, '/api/validate', { source: draft, extractNotes: extracted.data.notes });
  assert.equal(validated.status, 200);
  assert.equal(validated.data.result.all_four_pass, true);
  assert.equal(validated.data.result.disposition, 'ENABLE');
  assert.match(validated.data.logMd, /五列矩阵/);
  assert.match(validated.data.prompt, /书源问题求助/);
  assert.doesNotMatch(validated.data.prompt, /github_pat_/);

  const rulesOnly = await post(webPort, '/api/prompt', { source: draft, result: validated.data.result, scope: 'rules_only', goal: '检查规则' });
  assert.ok(rulesOnly.data.prompt.length < validated.data.prompt.length);
  assert.match(rulesOnly.data.prompt, /检查规则/);

  const multi = await post(webPort, '/api/extract', { mode: 'source', source: [draft, draft] });
  assert.equal(multi.status, 400);
  assert.match(multi.data.message, /一次只支持单条/);

  const ev = await post(webPort, '/api/evidence', { source: draft, result: 'pass', notes: '客户端实测通过', confirmed_by: 'Qi' });
  assert.equal(ev.status, 200);
  assert.ok(fs.existsSync(process.env.EVIDENCE_STORE));
  const store = JSON.parse(fs.readFileSync(process.env.EVIDENCE_STORE, 'utf-8'));
  assert.equal(store.records.length, 1);
  assert.equal(store.records[0].result, 'pass');
});

test('源库 API：抓取入库不导出、多选导出、校验成功记录时间点、三天筛选', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-webdb-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const web = createServer(store);
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${webPort}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
    return { status: r.status, data: await r.json() };
  };

  const imported = await post('/api/library/import', { mode: 'url', url: `http://127.0.0.1:${sitePort}/?from=home` });
  assert.equal(imported.status, 200);
  assert.equal(imported.data.item.last_validated_at, null);
  assert.equal(imported.data.stats.total, 1);
  assert.equal(imported.data.stats.due_not_successful_within_days, 1);

  const mockBase = `http://127.0.0.1:${sitePort}`;
  const raw = await post('/api/library/import', {
    mode: 'source',
    source: {
      bookSourceName: '本地可用源', bookSourceUrl: mockBase + '/', bookSourceType: 0,
      searchUrl: `${mockBase}/s?keyword={{key}}`,
      ruleSearch: { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
      ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
      ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
    },
  });
  assert.equal(raw.status, 200);
  assert.equal(raw.data.stats.total, 2);

  // 选中导出 2 条
  const ids = [imported.data.item.id, raw.data.item.id];
  const exported = await post('/api/library/export', { scope: 'selected', ids });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.count, 2);

  // 校验选中（本地 mock 站点四端全通）
  const validated = await post('/api/library/validate', { scope: 'selected', ids: [raw.data.item.id], workers: 2 });
  assert.equal(validated.status, 200);
  assert.equal(validated.data.workers, 2);
  assert.equal(validated.data.successful, 1);
  const okItem = validated.data.results[0];
  assert.equal(okItem.disposition, 'ENABLE');
  assert.ok(okItem.last_validated_at);
  assert.equal(store.stats().due_not_successful_within_days, 1);

  const expSuccess = await post('/api/library/export', { scope: 'successful' });
  assert.equal(expSuccess.data.count, 1);
  assert.equal(expSuccess.data.items[0].bookSourceName, okItem.name);

  // 天数筛选 3/7/30、分组修改、未成功显示失败类型
  const days7 = await getWeb(webPort, '/api/library?days=7');
  assert.equal(days7.data.stats.days, 7);
  const days30 = await getWeb(webPort, '/api/library?days=30');
  assert.equal(days30.data.stats.days, 30);
  const grouped = await post('/api/library/group', { id: okItem.id, group: '综合小说,综合书源' });
  assert.equal(grouped.status, 200);
  assert.equal(grouped.data.item.group_name, '综合小说,综合书源');
  assert.ok(grouped.data.item.last_validated_at);
  const badItem = days7.data.items.find((x) => x.id !== okItem.id);
  assert.equal(badItem.successful, false);
  assert.equal(badItem.error_type, 'UNVALIDATED');
  assert.equal(badItem.error_label, '未校验');
  assert.equal(okItem.type_label, '小说');

  // 查重接口与停止校验接口
  const dedupe = await post('/api/library/dedupe', { threshold: 0.86 });
  assert.equal(dedupe.status, 200);
  assert.ok(Array.isArray(dedupe.data.groups));
  assert.equal(dedupe.data.summary.total_groups >= 0, true);
  const stopIdle = await post('/api/library/validate/stop', {});
  assert.equal(stopIdle.status, 200);
  assert.equal(stopIdle.data.stopped, false);
});

function getWeb(port, pathname) {
  return fetch(`http://127.0.0.1:${port}${pathname}`).then(async (r) => ({ status: r.status, data: await r.json() }));
}

test('停止校验：中断在途请求并保留已完成结果', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-stop-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const slow = http.createServer((_req, res) => {
    setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(HOME_HTML); }, 1500);
  });
  const web = createServer(store);
  await Promise.all([new Promise((r) => slow.listen(0, '127.0.0.1', r)), new Promise((r) => web.listen(0, '127.0.0.1', r))]);
  t.after(async () => {
    await Promise.all([new Promise((r) => web.close(r)), new Promise((r) => slow.close(r))]);
    store.close(); fs.rmSync(tmpDb, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${web.address().port}`;
  const post = async (p, b) => (await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) })).json();
  const src = {
    bookSourceName: '慢站点', bookSourceUrl: `http://127.0.0.1:${slow.address().port}/`, bookSourceType: 0,
    searchUrl: `http://127.0.0.1:${slow.address().port}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
  for (let i = 0; i < 3; i++) {
    store.upsert({ source: { ...src, bookSourceUrl: src.bookSourceUrl + `?n=${i}` }, origin: 'test' });
  }
  const task = post('/api/library/validate', { scope: 'all', workers: 3, timeoutMs: 10000 });
  await new Promise((r) => setTimeout(r, 150));
  const stopped = await post('/api/library/validate/stop', {});
  assert.equal(stopped.stopped, true);
  const done = await task;
  assert.equal(done.stopped, true);
  assert.ok(done.completed < done.total, '停止后不应完成全部任务');
});

test('编辑与合并：相似书源对比、合并 prompt、保存回源库、未通过原因计入分组', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-edit-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const web = createServer(store);
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${webPort}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
    return { status: r.status, data: await r.json() };
  };
  const siteBase = `http://127.0.0.1:${sitePort}`;
  const good = {
    bookSourceName: '本地可用源', bookSourceUrl: `${siteBase}/`, bookSourceType: 0,
    searchUrl: `${siteBase}/s?keyword={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
  // 同根不同身份键（带 query）：一条规则可用，一条规则失效
  const bad = { ...good, bookSourceName: '本地可用源（坏规则）', bookSourceUrl: `${siteBase}/?v=2`,
    ruleSearch: { bookList: '@css:.not-exist', name: 'tag.a@text', bookUrl: 'tag.a@href' } };
  const imp1 = await post('/api/library/import', { mode: 'source', source: good });
  const imp2 = await post('/api/library/import', { mode: 'source', source: bad });
  assert.equal(imp1.status, 200);
  assert.equal(imp2.status, 200);
  assert.notEqual(imp1.data.item.id, imp2.data.item.id);

  // 1) 相似书源：输入 bad 时并排返回 good（同根 URL）
  const sim = await post('/api/library/similar', { source: bad, exclude_id: imp2.data.item.id });
  assert.equal(sim.status, 200);
  const hit = sim.data.items.find((x) => x.id === imp1.data.item.id);
  assert.ok(hit, '应命中同根 URL 的已有书源');
  assert.ok(hit.reasons.includes('exact_root'));
  assert.ok(hit.rules && typeof hit.rules.bookList === 'string');

  // 2) 合并 prompt：包含当前草稿 + 两条库内书源
  const mp = await post('/api/library/merge-prompt', { groups: [{ ids: [imp1.data.item.id, imp2.data.item.id], reasons: ['exact_root'], source: bad }] });
  assert.equal(mp.status, 200);
  assert.match(mp.data.prompt, /重复 \/ 相似书源合并求助/);
  assert.match(mp.data.prompt, /合并要求/);
  assert.match(mp.data.prompt, /当前输入草稿/);
  assert.match(mp.data.prompt, /"bookSourceName": "本地可用源"/);
  assert.equal(mp.data.source_count, 3);

  // 3) 校验未通过：失败原因自动计入分组，且不污染书源 JSON 的 bookSourceGroup
  const v1 = await post('/api/library/validate', { scope: 'selected', ids: [imp2.data.item.id] });
  assert.equal(v1.status, 200);
  const failed = v1.data.results[0];
  assert.equal(failed.successful, false);
  assert.match(failed.group_name, /未通过:/);
  const rowAfterFail = store.get(imp2.data.item.id);
  assert.doesNotMatch(String(rowAfterFail.source.bookSourceGroup || ''), /未通过:/, '自动分组标签只写 group_name 列，不写进书源 JSON');

  // 4) 编辑页提交校验（带 libraryId）：修好规则后写回源库、通过并清除未通过标签
  const fixed = { ...good, bookSourceUrl: bad.bookSourceUrl };
  const v2 = await post('/api/validate', { source: fixed, libraryId: imp2.data.item.id });
  assert.equal(v2.status, 200);
  assert.equal(v2.data.result.disposition, 'ENABLE');
  assert.equal(v2.data.library.id, imp2.data.item.id);
  assert.ok(v2.data.library.last_validated_at);
  assert.doesNotMatch(v2.data.library.group_name || '', /未通过:/);

  // 5) 保存到源库：规则变更 → 成功时间失效；规则未变 → 保留
  const up = await post('/api/library/update', { id: imp2.data.item.id, source: { ...fixed, bookSourceName: '本地可用源（已编辑）' } });
  assert.equal(up.status, 200);
  assert.equal(up.data.item.name, '本地可用源（已编辑）');
  assert.equal(up.data.rules_changed, true);
  assert.equal(up.data.item.last_validated_at, null);
});

test('合并工作流收口：应用合并结果替换整组旧书源并自动校验，契约非法不改源库', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-apply-merge-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const site = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const html = p === '/' ? HOME_HTML : p === '/s' ? SEARCH_HTML : p === '/b/1' ? DETAIL_HTML : p === '/catalog/1' ? TOC_HTML : CONTENT_HTML;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  const web = createServer(store);
  const sitePort = await listen(site);
  const webPort = await listen(web);
  t.after(async () => { await close(web); await close(site); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${webPort}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
    return { status: r.status, data: await r.json() };
  };
  const siteBase = `http://127.0.0.1:${sitePort}`;
  const good = {
    bookSourceName: '本地可用源', bookSourceUrl: `${siteBase}/`, bookSourceType: 0,
    searchUrl: `${siteBase}/s?keyword={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
    ruleBookInfo: { name: 'tag.title@text', tocUrl: '@css:a[href*="catalog"]@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
  // 同站点的 3 条重复书源：一条规则可用、两条规则失效
  const r1 = store.upsert({ source: { ...good, bookSourceGroup: '综合书源' }, origin: 'test' });
  const r2 = store.upsert({ source: { ...good, bookSourceName: '重复B', bookSourceUrl: `${siteBase}/#`, bookSourceGroup: '综合书源,搜索目录失效',
    ruleToc: { chapterList: '@css:.not-exist' } }, origin: 'test' });
  const r3 = store.upsert({ source: { ...good, bookSourceName: '重复C', bookSourceUrl: `${siteBase}/?v=2`, bookSourceGroup: '综合书源',
    ruleContent: { content: '@css:.not-exist' } }, origin: 'test' });
  assert.equal(store.stats().total, 3);

  // 1) 合并结果契约不完整 → 400，且不删除任何旧书源
  const bad = await post('/api/library/apply-merge', { ids: [r1.id, r2.id, r3.id], source: { bookSourceName: '缺字段', bookSourceUrl: `${siteBase}/` } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.message, /契约校验未通过/);
  assert.equal(store.stats().total, 3, '契约非法时不得改动源库');

  // 2) 应用合法合并结果：替换 3 条为 1 条（同身份原地保留 id），并自动校验通过
  const merged = { ...good, bookSourceName: '本地可用源（合并）', bookSourceGroup: '综合书源' };
  const applied = await post('/api/library/apply-merge', { groups: [{ ids: [r1.id, r2.id, r3.id], source: merged }], validate: true });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.applied.length, 1);
  const a1 = applied.data.applied[0];
  assert.deepEqual([...a1.replaced_ids].sort((x, y) => x - y), [r1.id, r2.id, r3.id].sort((x, y) => x - y));
  assert.equal(a1.kept_id, r1.id);
  assert.deepEqual([...a1.deleted_ids].sort((x, y) => x - y), [r2.id, r3.id].sort((x, y) => x - y));
  assert.equal(a1.validated, true);
  assert.equal(a1.library.id, r1.id);
  assert.equal(a1.library.name, '本地可用源（合并）');
  assert.equal(a1.library.successful, true);
  assert.equal(a1.library.verdict, 'valid');
  assert.equal(a1.library.disposition, 'ENABLE');
  assert.ok(a1.log_md.length > 0);
  assert.equal(store.stats().total, 1);
  assert.equal(store.get(r2.id), null);
  assert.equal(store.get(r3.id), null);

  // 3) 多组 + 新身份（与旧记录都不同）：旧记录删除、新身份入库并自动校验；未通过的组把原因计入分组
  const g2a = store.upsert({ source: { ...good, bookSourceName: 'G2-A', bookSourceUrl: `${siteBase}/?g=2`, bookSourceGroup: '分组二' }, origin: 'test' });
  const g2b = store.upsert({ source: { ...good, bookSourceName: 'G2-B', bookSourceUrl: `${siteBase}/?g=2#`, bookSourceGroup: '分组二' }, origin: 'test' });
  const g3 = store.upsert({ source: { ...good, bookSourceName: 'G3', bookSourceUrl: `${siteBase}/?g=3`, bookSourceGroup: '分组三' }, origin: 'test' });
  const multi = await post('/api/library/apply-merge', {
    groups: [
      { ids: [g2a.id, g2b.id], source: { ...good, bookSourceName: 'G2-合并', bookSourceUrl: `${siteBase}/g2`, bookSourceGroup: '分组二' } },
      { ids: [g3.id], source: { ...good, bookSourceName: 'G3-合并（坏规则）', bookSourceUrl: `${siteBase}/?g=3`, bookSourceGroup: '分组三',
        ruleSearch: { bookList: '@css:.not-exist', name: 'tag.a@text', bookUrl: 'tag.a@href' } } },
    ],
    validate: true,
  });
  assert.equal(multi.status, 200);
  assert.equal(multi.data.applied.length, 2);
  const m0 = multi.data.applied[0];
  assert.equal(m0.kept_id, null, '新身份不与旧记录同键 → 新建记录');
  assert.equal(m0.library.name, 'G2-合并');
  assert.equal(m0.library.successful, true);
  assert.equal(store.get(g2a.id), null);
  assert.equal(store.get(g2b.id), null);
  const m1 = multi.data.applied[1];
  assert.equal(m1.kept_id, g3.id, '同身份旧记录原地更新');
  assert.equal(m1.library.successful, false);
  assert.match(m1.library.group_name || '', /未通过:/);
  assert.doesNotMatch(String(store.get(g3.id).source.bookSourceGroup || ''), /未通过:/, '自动分组标签不写进书源 JSON');
  assert.equal(store.stats().total, 3);
});

test('批量校验进度：运行中轮询 /api/library/validate/status 能看到实时完成数，结束后 running=false', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-progress-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const slow = http.createServer((_req, res) => {
    setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(HOME_HTML); }, 350);
  });
  const web = createServer(store);
  await Promise.all([new Promise((r) => slow.listen(0, '127.0.0.1', r)), new Promise((r) => web.listen(0, '127.0.0.1', r))]);
  t.after(async () => {
    await Promise.all([new Promise((r) => web.close(r)), new Promise((r) => slow.close(r))]);
    store.close(); fs.rmSync(tmpDb, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${web.address().port}`;
  const post = async (p, b) => (await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) })).json();
  for (let i = 0; i < 3; i++) {
    store.upsert({ source: {
      bookSourceName: '慢站点' + i, bookSourceUrl: `http://127.0.0.1:${slow.address().port}/?n=${i}`, bookSourceType: 0,
      searchUrl: `http://127.0.0.1:${slow.address().port}/search?q={{key}}`,
      ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
      ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
    }, origin: 'test' });
  }
  const task = post('/api/library/validate', { scope: 'all', workers: 1, timeoutMs: 5000 });
  await new Promise((r) => setTimeout(r, 550));
  const mid = await getWeb(web.address().port, '/api/library/validate/status');
  assert.equal(mid.data.progress.running, true);
  assert.equal(mid.data.progress.total, 3);
  assert.ok(mid.data.progress.completed >= 1 && mid.data.progress.completed < 3, '运行中应能轮询到递增的已完成数');
  assert.ok(Array.isArray(mid.data.progress.active) && mid.data.progress.active.length === 1, '应能看到当前进行中的书源');
  assert.ok(Array.isArray(mid.data.progress.recent) && mid.data.progress.recent.length >= 1, '应返回最近完成的行用于实时刷新表格');
  assert.match(mid.data.progress.recent[0].group_name, /未通过:/, '失败行的分组应实时带上未通过原因');
  assert.equal(mid.data.progress.recent[0].log_md, undefined, '进度 recent 不应携带 log_md 大字段');
  assert.equal(mid.data.progress.recent[0].prompt_md, undefined, '进度 recent 不应携带 prompt_md 大字段');
  const done = await task;
  assert.equal(done.total, 3);
  const after = await getWeb(web.address().port, '/api/library/validate/status');
  assert.equal(after.data.progress.running, false);
  assert.equal(after.data.progress.completed, 3);
  assert.equal(after.data.progress.active.length, 0);
});

test('部分链路失败给出具体环节：失败类型带（目录）且分组标签可回填为具体链路', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const { failGroupLabel } = require('../server');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-partial-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const web = createServer(store);
  const webPort = await listen(web);
  t.after(async () => { await close(web); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const row = store.upsert({ source: {
    bookSourceName: '目录坏源', bookSourceUrl: 'https://partial.test/', bookSourceType: 0,
    searchUrl: 'https://partial.test/s?q={{key}}', ruleSearch: { bookList: 'li' }, ruleToc: { chapterList: 'li' }, ruleContent: { content: 'div' },
  }, origin: 'test' });
  const result = {
    verdict: 'unknown', disposition: 'REVIEW', error_kind: 'PARTIAL_CHAIN', all_four_pass: false, kuyue_groups: [],
    stage_matrix: {
      search: { status: 'passed' }, discovery: { status: 'not_applicable' }, info: { status: 'passed' },
      toc: { status: 'failed', error_kind: 'TOC_EMPTY' }, content: { status: 'skipped' },
    },
  };
  store.recordValidation(row.id, result, { failGroup: failGroupLabel(result) });
  assert.equal(failGroupLabel(result), '部分链路失败（目录）');
  const list = await getWeb(webPort, '/api/library?days=7');
  const item = list.data.items.find((x) => x.id === row.id);
  assert.equal(item.error_type, 'PARTIAL_CHAIN');
  assert.equal(item.error_label, '部分链路失败（目录）');
  assert.deepEqual(item.failed_stages, ['目录']);
  assert.match(item.group_name, /未通过:部分链路失败（目录）/);
  // 多条链路失败时按链路顺序列出
  const two = { ...result, stage_matrix: { ...result.stage_matrix, toc: { status: 'failed' }, content: { status: 'failed' } } };
  assert.equal(failGroupLabel(two), '部分链路失败（目录、正文）');
});

test('删除 API 保护已确定成功源，仅删除非成功源', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-delete-protect-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const web = createServer(store);
  const webPort = await listen(web);
  t.after(async () => { await close(web); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const ok = store.upsert({ source: {
    bookSourceName: '成功源', bookSourceUrl: 'https://ok.test/', bookSourceType: 0,
    searchUrl: 'https://ok.test/s?q={{key}}', ruleSearch: { bookList: 'li' }, ruleToc: { chapterList: 'li' }, ruleContent: { content: 'div' },
  }, origin: 'test' });
  const dead = store.upsert({ source: {
    bookSourceName: '失效源', bookSourceUrl: 'https://dead.test/', bookSourceType: 0,
    searchUrl: 'https://dead.test/s?q={{key}}', ruleSearch: { bookList: 'li' }, ruleToc: { chapterList: 'li' }, ruleContent: { content: 'div' },
  }, origin: 'test' });
  store.recordValidation(ok.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
  const res = await fetch(`http://127.0.0.1:${webPort}/api/library/delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [ok.id, dead.id] }),
  }).then((r) => r.json());
  assert.equal(res.deleted, 1);
  assert.deepEqual(res.protected_ids, [ok.id]);
  assert.ok(store.get(ok.id));
  assert.equal(store.get(dead.id), null);
});

test('源库分组与顺序 API：分组管理、批量打标签、手工排序与导出顺序', async (t) => {
  const { LibraryStore } = require('../../db/store');
  const tmpDb = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-web-groups-'));
  const store = new LibraryStore(path.join(tmpDb, 'library.sqlite'));
  const web = createServer(store);
  const webPort = await listen(web);
  t.after(async () => { await close(web); store.close(); fs.rmSync(tmpDb, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${webPort}`;
  const post = async (p, b) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
    return { status: r.status, data: await r.json() };
  };
  const make = (name, group) => store.upsert({ source: { ...sampleSource(name), bookSourceGroup: group }, origin: 'test' });
  function sampleSource(name) {
    return { bookSourceName: name, bookSourceUrl: 'https://g.test/' + encodeURIComponent(name), bookSourceType: 0,
      searchUrl: 'https://g.test/s?q={{key}}', ruleSearch: { bookList: 'li' }, ruleToc: { chapterList: 'li' }, ruleContent: { content: 'div' } };
  }
  const a = make('甲', '综合书源');
  const b = make('乙', '漫画');
  const c = make('丙', '');

  const list = await getWeb(webPort, '/api/library?sort=manual');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.items.map((x) => x.id), [a.id, b.id, c.id]);
  assert.ok(list.data.groups && Array.isArray(list.data.groups.groups));
  assert.equal(list.data.groups.ungrouped, 1);

  const created = await post('/api/library/groups', { action: 'create', name: '精选' });
  assert.equal(created.status, 200);
  assert.equal(created.data.groups.groups.some((g) => g.name === '精选' && g.count === 0), true);

  const batched = await post('/api/library/group/batch', { ids: [a.id, c.id], action: 'add', group: '精选' });
  assert.equal(batched.status, 200);
  assert.equal(batched.data.updated, 2);
  assert.equal(store.get(a.id).group_name, '综合书源,精选');

  const renamed = await post('/api/library/groups', { action: 'rename', from: '漫画', to: '国漫' });
  assert.equal(renamed.status, 200);
  assert.equal(store.get(b.id).group_name, '国漫');

  const reorderedGroups = await post('/api/library/groups', { action: 'reorder', ordered_names: ['精选', '国漫', '综合书源'] });
  assert.equal(reorderedGroups.status, 200);
  assert.deepEqual(reorderedGroups.data.groups.groups.map((g) => g.name), ['精选', '国漫', '综合书源']);

  const deleted = await post('/api/library/groups', { action: 'delete', name: '国漫', move_to: '综合书源' });
  assert.equal(deleted.status, 200);
  assert.equal(store.get(b.id).group_name, '综合书源');

  const reordered = await post('/api/library/reorder', { ordered_ids: [c.id, a.id, b.id] });
  assert.equal(reordered.status, 200);
  assert.equal(reordered.data.updated, 3);
  assert.equal(reordered.data.items, undefined);
  const afterReorder = await getWeb(webPort, '/api/library?sort=manual');
  assert.deepEqual(afterReorder.data.items.map((x) => x.id), [c.id, a.id, b.id]);
  const exported = await post('/api/library/export', { scope: 'successful' });
  assert.equal(exported.data.count, 0);
  const all = await post('/api/library/export', { scope: 'selected', ids: [c.id, a.id, b.id] });
  assert.deepEqual(all.data.items.map((s) => s.bookSourceName), ['丙', '甲', '乙']);
  const byName = await getWeb(webPort, '/api/library?sort=name');
  assert.deepEqual(byName.data.items.map((x) => x.name), ['丙', '乙', '甲']);
});

test('前端模块化静态资源：index.html 使用 ES module 入口，全部模块可访问且非白名单 404', async (t) => {
  const store = new (require('../../db/store').LibraryStore)(path.join(tmp, 'static-library.sqlite'));
  const web = createServer(store);
  const webPort = await listen(web);
  t.after(async () => { await close(web); store.close(); });
  const html = await fetch(`http://127.0.0.1:${webPort}/`).then((r) => r.text());
  assert.match(html, /<script type="module" src="\/js\/main\.js"><\/script>/);

  const publicDir = path.join(__dirname, '..', 'public');
  const modules = fs.readdirSync(path.join(publicDir, 'js')).filter((f) => f.endsWith('.js')).sort();
  assert.ok(modules.length >= 10, '前端应已拆分为多个模块');
  for (const name of modules) {
    const resp = await fetch(`http://127.0.0.1:${webPort}/js/${name}`);
    assert.equal(resp.status, 200, `/js/${name} 应可访问`);
    assert.match(resp.headers.get('content-type') || '', /javascript/);
    assert.ok((await resp.text()).length > 0);
  }
  for (const denied of ['/app.js', '/js/../server.js', '/js/nonexistent.js']) {
    const resp = await fetch(`http://127.0.0.1:${webPort}${denied}`);
    assert.equal(resp.status, 404, `${denied} 应被白名单拒绝`);
  }
});
