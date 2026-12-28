'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { LibraryStore } = require('../store');
const { importExistingSources } = require('../import-existing');

function tmpDir(prefix = 'booksource-tx-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function sample(id, name = `源${id}`) {
  return {
    bookSourceName: name, bookSourceUrl: `https://example.com/${id}`, bookSourceType: 0,
    searchUrl: `https://example.com/${id}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
}

test('事务原子性：合并替换中途失败完整回滚，不出现旧源已删新源未写入', () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'), { autoBackup: false });
  try {
    const a = store.upsert({ source: sample('a', '甲') });
    const b = store.upsert({ source: sample('b', '乙') });
    const c = store.upsert({ source: sample('c', '丙') });
    store.recordValidation(a.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    const beforeA = store.get(a.id);
    const snapshot = store.list().map((r) => ({ id: r.id, name: r.name, group: r.group_name, validated: r.last_validated_at_ms, verdict: r.verdict }));
    const origUpdate = store.updateSource.bind(store);
    // 同身份合并：先删除其它旧行，再更新保留行时模拟写入失败 → 删除也必须回滚
    store.updateSource = () => { throw new Error('simulated-update-failure'); };
    try {
      assert.throws(() => store.replaceGroupWithMerged({
        ids: [a.id, b.id, c.id], source: sample('a', '甲-合并'), origin: 'merge', skipBackup: true,
      }), /simulated-update-failure/);
    } finally { store.updateSource = origUpdate; }
    const after = store.list().map((r) => ({ id: r.id, name: r.name, group: r.group_name, validated: r.last_validated_at_ms, verdict: r.verdict }));
    assert.deepEqual(after, snapshot, '失败后所有行与字段必须保持原样');
    assert.equal(store.stats().total, 3);
    assert.equal(store.get(b.id).name, '乙');
    assert.equal(store.get(c.id).name, '丙');
    assert.equal(store.get(a.id).last_validated_at_ms, beforeA.last_validated_at_ms);

    // 新身份合并：先删旧行，再插入新行时模拟失败 → 旧行必须恢复
    const origUpsert = store.upsert.bind(store);
    store.upsert = () => { throw new Error('simulated-insert-failure'); };
    try {
      assert.throws(() => store.replaceGroupWithMerged({
        ids: [a.id, b.id, c.id], source: sample('z', '新身份合并'), origin: 'merge', skipBackup: true,
      }), /simulated-insert-failure/);
    } finally { store.upsert = origUpsert; }
    assert.deepEqual(store.list().map((r) => ({ id: r.id, name: r.name, group: r.group_name, validated: r.last_validated_at_ms, verdict: r.verdict })), snapshot);
    assert.equal(store.stats().total, 3);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('事务原子性：批量打标签 / 客户端校验合并 / 批量导入中途失败均完整回滚', () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'), { autoBackup: false });
  try {
    const a = store.upsert({ source: sample('a', '甲') });
    const b = store.upsert({ source: sample('b', '乙') });
    // 批量打标签：第二条失败 → 第一条与新建分组都回滚
    const origSetGroups = store.setRowGroups.bind(store);
    let calls = 0;
    store.setRowGroups = (id, groups) => {
      calls += 1;
      if (calls === 2) throw new Error('simulated-batch-group-failure');
      return origSetGroups(id, groups);
    };
    try {
      assert.throws(() => store.batchGroup({ ids: [a.id, b.id], action: 'add', group: '新分组' }, { skipBackup: true }), /simulated-batch-group-failure/);
    } finally { store.setRowGroups = origSetGroups; }
    assert.equal(store.get(a.id).group_name, '');
    assert.equal(store.get(b.id).group_name, '');
    assert.equal(store.groupStats().groups.some((g) => g.name === '新分组'), false, '失败回滚不应留下空分组');

    // 客户端校验合并：第二条写入前失败 → 第一条也回滚
    const origGet = store.get.bind(store);
    store.get = (id) => {
      if (Number(id) === b.id || (store._failOnB && Number(id) === b.id)) throw new Error('simulated-client-failure');
      return origGet(id);
    };
    // 用包装计数：第一次 get(a) 正常，get(b) 抛错
    let getCalls = 0;
    store.get = (id) => {
      getCalls += 1;
      if (Number(id) === b.id) throw new Error('simulated-client-failure');
      return origGet(id);
    };
    try {
      assert.throws(() => store.applyClientValidation([
        { id: a.id, ok: true, failGroups: [] },
        { id: b.id, ok: false, failGroups: ['网站失效'] },
      ], { skipBackup: true }), /simulated-client-failure/);
    } finally { store.get = origGet; }
    assert.equal(store.get(a.id).last_validated_at, null);
    assert.equal(store.get(b.id).group_name, '');

    // 批量导入：第二条 upsert 失败 → 第一条也回滚（整批单事务）
    const srcDir = path.join(tmp, 'sources');
    const repDir = path.join(tmp, 'reports');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(repDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'full-670-normalized.json'), JSON.stringify([sample('imp1', '导入一'), sample('imp2', '导入二')]));
    const origUpsert = store.upsert.bind(store);
    let upsertCalls = 0;
    store.upsert = (args) => {
      upsertCalls += 1;
      if (upsertCalls === 2) throw new Error('simulated-import-failure');
      return origUpsert(args);
    };
    try {
      assert.throws(() => importExistingSources({ store, sourcesDir: srcDir, reportsDir: repDir }), /simulated-import-failure/);
    } finally { store.upsert = origUpsert; }
    assert.equal(store.stats().total, 2, '批量导入失败不得留下已导入的半批数据');
    assert.equal(store.getByKey('https://example.com/imp1|0'), null);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('事务边界：嵌套 SAVEPOINT 回滚内层不影响外层；异常后连接与事务深度恢复', () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'), { autoBackup: false });
  try {
    const out = store.withTransaction(() => {
      const a = store.upsert({ source: sample('outer-a', '外层A') });
      try {
        store.withTransaction(() => {
          store.upsert({ source: sample('inner-b', '内层B') });
          throw new Error('inner-fail');
        });
      } catch (_) { /* 外层继续 */ }
      const c = store.upsert({ source: sample('outer-c', '外层C') });
      return { aId: a.id, cId: c.id };
    });
    assert.deepEqual(store.list().map((r) => r.name).sort(), ['外层A', '外层C'].sort());
    assert.equal(store.getByKey('https://example.com/inner-b|0'), null);
    assert.ok(out.aId && out.cId);
    assert.equal(store._txDepth, 0, '嵌套回滚后事务深度必须归零');
    assert.throws(() => store.withTransaction(() => { store.upsert({ source: sample('rollback-x', '回滚X') }); throw new Error('outer-fail'); }));
    assert.equal(store.getByKey('https://example.com/rollback-x|0'), null);
    assert.equal(store._txDepth, 0);
    // 事务回调返回 Promise 必须拒绝，避免异步事务误提交
    assert.throws(() => store.withTransaction(async () => 1), /同步函数/);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('并发合并同一重复组：多连接同时提交后无重复、无丢失、无部分提交', async () => {
  const tmp = tmpDir();
  const dbPath = path.join(tmp, 'concurrent.sqlite');
  const store = new LibraryStore(dbPath, { autoBackup: false });
  let ids;
  let merged;
  try {
    const a = store.upsert({ source: { ...sample('dup', '重复A'), bookSourceGroup: '综合书源' } });
    const b = store.upsert({ source: { ...sample('dup', '重复B'), bookSourceUrl: 'https://example.com/dup#' } });
    const c = store.upsert({ source: { ...sample('dup', '重复C'), bookSourceUrl: 'https://example.com/dup?x=1' } });
    ids = [a.id, b.id, c.id];
    merged = { ...sample('dup', '合并后'), bookSourceUrl: 'https://example.com/dup', bookSourceGroup: '综合书源' };
    assert.equal(store.stats().total, 3);
  } finally { store.close(); }

  const storePath = path.resolve(__dirname, '..', 'store.js');
  const childScript = `
    const { LibraryStore } = require(${JSON.stringify(storePath)});
    const [dbPath, idsJson, sourceJson, startAt] = process.argv.slice(1);
    const ids = JSON.parse(idsJson);
    const source = JSON.parse(sourceJson);
    const s = new LibraryStore(dbPath, { autoBackup: false, backupBeforeMigration: false });
    try {
      while (Date.now() < Number(startAt)) { /* spin to hit the same moment */ }
      const rep = s.replaceGroupWithMerged({ ids, source, origin: 'merge', skipBackup: true });
      process.stdout.write(JSON.stringify({ ok: true, kept_id: rep.kept_id, deleted_ids: rep.deleted_ids, item_id: rep.item.id }));
    } catch (e) {
      process.stdout.write(JSON.stringify({ ok: false, error: e.message }));
      process.exitCode = 1;
    } finally { s.close(); }
  `;
  const startAt = Date.now() + 400;
  function runChild() {
    return new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', childScript, '--', dbPath, JSON.stringify(ids), JSON.stringify(merged), String(startAt)], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('child timeout')); }, 15000);
      proc.stdout.on('data', (d) => { out += d.toString(); });
      proc.stderr.on('data', (d) => { err += d.toString(); });
      proc.on('error', (e) => { clearTimeout(timer); reject(e); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(new Error('child exit ' + code + ': ' + err + ' ' + out));
        try { resolve(JSON.parse(out)); } catch (e) { reject(new Error('bad child output: ' + out + ' ' + err)); }
      });
    });
  }
  const results = await Promise.all([runChild(), runChild(), runChild()]);
  for (const r of results) assert.equal(r.ok, true, '并发合并请求应幂等成功：' + JSON.stringify(r));

  const check = new LibraryStore(dbPath, { autoBackup: false, backupBeforeMigration: false });
  try {
    assert.equal(check.stats().total, 1, '并发合并后同一组只能剩 1 条');
    const rows = check.list();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, '合并后');
    assert.equal(rows[0].group_name, '综合书源');
    assert.equal(rows[0].identity_key, 'https://example.com/dup|0');
    assert.equal(check.db.prepare('SELECT COUNT(*) AS c FROM book_sources WHERE identity_key=?').get('https://example.com/dup|0').c, 1);
    // 每个子进程都看到同一个保留 id（同身份原地更新），且无部分删除
    const kept = results.map((r) => r.kept_id);
    assert.equal(new Set(kept).size, 1);
    assert.ok(ids.includes(kept[0]));
    for (const oldId of ids.filter((x) => x !== kept[0])) assert.equal(check.get(oldId), null);
  } finally { check.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
