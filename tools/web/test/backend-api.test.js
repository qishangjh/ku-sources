'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../../db/store');
const { JobManager } = require('../../db/jobs');
const { createServer } = require('../server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function tmpDir(prefix = 'booksource-api-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function sample(id, extra = {}) {
  return {
    bookSourceName: `源${id}`, bookSourceUrl: `https://example.com/${id}`, bookSourceType: 0,
    searchUrl: `https://example.com/${id}/s?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' }, ...extra,
  };
}
function invalidSource(name = '坏源') {
  return { bookSourceName: name, bookSourceUrl: `https://bad.test/${encodeURIComponent(name)}`, bookSourceType: 0 };
}
function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function closeServer(server) { return new Promise((resolve) => server.close(resolve)); }
function setup(t, { storeOpts = {}, serverOpts = {} } = {}) {
  const tmp = tmpDir();
  const dbPath = path.join(tmp, 'library.sqlite');
  const store = new LibraryStore(dbPath, { autoBackup: false, ...storeOpts });
  const web = createServer(store, { logger: () => {}, ...serverOpts });
  const ready = listen(web).then((port) => ({ tmp, dbPath, store, web, base: `http://127.0.0.1:${port}` }));
  t.after(async () => {
    try { await closeServer(web); } catch (_) {}
    try { store.close(); } catch (_) {}
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  });
  return ready;
}
async function reqJson(base, pathname, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = raw ? body : JSON.stringify(body);
  }
  const resp = await fetch(base + pathname, init);
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: resp.status, headers: resp.headers, body: json, text };
}
async function waitJob(base, id, predicate = (j) => j.status === 'succeeded' || j.status === 'failed' || j.status === 'cancelled', timeoutMs = 8000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    const r = await reqJson(base, `/api/jobs/${id}`);
    last = r.body && r.body.data && r.body.data.job;
    if (last && predicate(last)) return last;
    await sleep(30);
  }
  throw new Error('等待任务超时：' + JSON.stringify(last && { id: last.id, status: last.status, progress: last.progress }));
}

test('统一 API 契约：success/error 信封、meta 与 X-Request-Id、v1 别名、分页、413 与参数错误', async (t) => {
  const { store, base } = await setup(t);
  for (let i = 1; i <= 12; i++) store.upsert({ source: sample('p' + i) });

  // /api/meta：数据库区分（runtime/seed/backup）与 schema 信息
  const meta = await reqJson(base, '/api/meta', { headers: { 'X-Request-Id': 'trace-meta-001' } });
  assert.equal(meta.status, 200);
  assert.equal(meta.body.success, true);
  assert.equal(meta.body.code, 0);
  assert.equal(meta.body.data.schema.schema_version, 3);
  assert.equal(meta.body.data.runtime_db, store.dbPath);
  assert.match(meta.body.data.seed_db, /tools[\\/]db[\\/]data[\\/]library\.sqlite$/);
  assert.equal(meta.body.data.backup_dir, store.backupDir);
  assert.ok(meta.body.data.features.includes('jobs') && meta.body.data.features.includes('backups'));
  assert.equal(meta.body.meta.request_id, 'trace-meta-001');
  assert.equal(meta.headers.get('x-request-id'), 'trace-meta-001');
  assert.equal(meta.body.meta.api_version, '1');

  // /api/v1 别名
  const v1 = await reqJson(base, '/api/v1/library?page=2&pageSize=5&sort=id');
  assert.equal(v1.status, 200);
  assert.equal(v1.body.success, true);
  assert.equal(v1.body.data.items.length, 5);
  assert.deepEqual(v1.body.data.pagination, { page: 2, page_size: 5, total: 12, pages: 3 });
  assert.equal(v1.body.meta.pagination.total, 12);
  assert.equal(v1.body.items, undefined, '/api/v1 不再复制顶层旧版字段');
  assert.equal(v1.body.data.items[0].name, '源p6');
  // 未传分页参数时保持旧行为：返回全部
  const all = await reqJson(base, '/api/library');
  assert.equal(all.body.data.items.length, 12);
  assert.equal(all.body.items.length, 12);
  assert.equal(all.body.data.pagination, undefined);

  // 404 统一错误信封 + 旧字段兼容
  const nf = await reqJson(base, '/api/library/999999');
  assert.equal(nf.status, 404);
  assert.equal(nf.body.success, false);
  assert.equal(nf.body.code, 404);
  assert.equal(nf.body.error.code, 'NOT_FOUND');
  assert.ok(nf.body.error.message);
  assert.equal(nf.body.message, nf.body.error.message);
  assert.ok(nf.body.meta.request_id);
  assert.equal(nf.headers.get('x-request-id'), nf.body.meta.request_id);

  // 参数校验错误
  const bad = await reqJson(base, '/api/v1/validate', { method: 'POST', body: {} });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.success, false);
  assert.equal(bad.body.error.code, 'BAD_REQUEST');
  const badScope = await reqJson(base, '/api/jobs', { method: 'POST', body: { type: 'validate', scope: 'nonsense' } });
  assert.equal(badScope.status, 400);
  assert.equal(badScope.body.error.code, 'VALIDATION_ERROR');

  // 非法 JSON / 非对象 JSON
  const badJson = await reqJson(base, '/api/prompt', { method: 'POST', raw: true, body: '{bad json' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error.code, 'INVALID_JSON');
  const badBody = await reqJson(base, '/api/prompt', { method: 'POST', raw: true, body: '[1,2]' });
  assert.equal(badBody.status, 400);
  assert.equal(badBody.body.error.code, 'INVALID_BODY');

  // 请求体 2MB 上限 → 413
  const huge = await reqJson(base, '/api/extract', {
    method: 'POST', body: { mode: 'source', source: 'x'.repeat(2 * 1024 * 1024 + 128) },
  });
  assert.equal(huge.status, 413);
  assert.equal(huge.body.success, false);
  assert.equal(huge.body.error.code, 'REQUEST_TOO_LARGE');

  // 非法方法 → 405 统一信封
  const put = await reqJson(base, '/api/meta', { method: 'PUT' });
  assert.equal(put.status, 405);
  assert.equal(put.body.error.code, 'METHOD_NOT_ALLOWED');
});

test('Job API：异步校验、详情/列表、幂等键、取消与重试、删除与清理、恢复时禁止覆盖', async (t) => {
  const { store, base } = await setup(t);
  // 慢站点：用于制造运行中任务
  let slow = true;
  const site = http.createServer((req, res) => {
    const timer = setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><div id="content">正文</div></body></html>');
    }, 1500);
    res.on('close', () => clearTimeout(timer));
  });
  const sitePort = await listen(site);
  t.after(async () => { try { await closeServer(site); } catch (_) {} });
  const bad = store.upsert({ source: invalidSource('待重启校验源') });
  const slowSource = {
    bookSourceName: '慢站点', bookSourceUrl: `http://127.0.0.1:${sitePort}/`, bookSourceType: 0,
    searchUrl: `http://127.0.0.1:${sitePort}/s?q={{key}}`,
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    ruleToc: { chapterList: '@css:a[href]' }, ruleContent: { content: 'id.content@text' },
  };
  const slowRow = store.upsert({ source: slowSource });

  // 1) 创建异步校验任务（202），幂等键重放返回同一任务（200）
  const created = await reqJson(base, '/api/jobs', {
    method: 'POST',
    body: { type: 'validate', scope: 'selected', ids: [bad.id], workers: 1, timeoutMs: 5000, idempotencyKey: 'idem-api-1' },
  });
  assert.equal(created.status, 202);
  assert.equal(created.body.success, true);
  const jobId = created.body.data.job.id;
  assert.match(jobId, /^job-/);
  assert.equal(created.body.data.job.total, 1);
  assert.equal(created.headers.get('location'), `/api/jobs/${jobId}`);
  const done = await waitJob(base, jobId);
  assert.equal(done.status, 'succeeded');
  assert.equal(done.total, 1);
  assert.equal(done.completed, 1);
  assert.equal(done.success, 0, 'S0 契约失败计入 failed 而非任务异常');
  assert.equal(done.failed, 1);
  assert.equal(done.items.length, 1);
  assert.equal(done.items[0].status, 'done');
  assert.equal(done.items[0].result.error_type, 'CONTRACT_INVALID');
  assert.equal(done.items[0].result.successful, false);
  const replay = await reqJson(base, '/api/jobs', {
    method: 'POST',
    body: { type: 'validate', scope: 'selected', ids: [bad.id], workers: 1, idempotencyKey: 'idem-api-1' },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.data.deduped, true);
  assert.equal(replay.body.data.job.id, jobId);

  // 列表与详情
  const listed = await reqJson(base, '/api/jobs?type=validate&status=succeeded&limit=10');
  assert.equal(listed.body.success, true);
  assert.ok(listed.body.data.jobs.some((j) => j.id === jobId));
  assert.equal(listed.body.data.total >= 1, true);
  const detail = await reqJson(base, `/api/jobs/${jobId}`);
  assert.equal(detail.body.data.job.id, jobId);
  assert.ok(Array.isArray(detail.body.data.job.items));

  // 2) 运行中任务：删除被拒 409、恢复数据库被拒 409、取消 → cancelled 且保留未完成计数
  const slowJob = await reqJson(base, '/api/jobs', {
    method: 'POST', body: { type: 'validate', scope: 'selected', ids: [slowRow.id], workers: 1, timeoutMs: 8000, idempotencyKey: 'idem-running-1' },
  });
  assert.equal(slowJob.status, 202);
  const slowId = slowJob.body.data.job.id;
  await waitJob(base, slowId, (j) => j.status === 'running');
  const runningState = await reqJson(base, `/api/jobs/${slowId}`);
  assert.equal(runningState.body.data.job.status, 'running', '幂等重放前原任务必须处于 running 状态');
  // 网络重试：原任务仍在运行时用同一幂等键重放，必须先命中幂等键返回原任务 200，而不是 409 BUSY
  const replayWhileRunning = await reqJson(base, '/api/jobs', {
    method: 'POST', body: { type: 'validate', scope: 'selected', ids: [slowRow.id], workers: 1, timeoutMs: 8000, idempotencyKey: 'idem-running-1' },
  });
  assert.equal(replayWhileRunning.status, 200);
  assert.equal(replayWhileRunning.body.data.deduped, true);
  assert.equal(replayWhileRunning.body.data.job.id, slowId);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE idempotency_key=?').get('idem-running-1').c, 1);
  // 不同幂等键的新任务仍应被活动任务检查拦截为 409
  const conflictOther = await reqJson(base, '/api/jobs', {
    method: 'POST', body: { type: 'validate', scope: 'selected', ids: [bad.id], workers: 1, idempotencyKey: 'idem-running-other' },
  });
  assert.equal(conflictOther.status, 409);
  assert.equal(conflictOther.body.error.code, 'BUSY');
  const delActive = await reqJson(base, `/api/jobs/${slowId}`, { method: 'DELETE' });
  assert.equal(delActive.status, 409);
  assert.equal(delActive.body.error.code, 'JOB_ACTIVE');
  const restoreBusy = await reqJson(base, '/api/backup/restore', { method: 'POST', body: { filename: 'whatever.sqlite', confirm: true } });
  assert.equal(restoreBusy.status, 409);
  assert.equal(restoreBusy.body.error.code, 'JOB_ACTIVE');
  const cancel = await reqJson(base, `/api/jobs/${slowId}/cancel`, { method: 'POST', body: {} });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.data.changed, true);
  const cancelled = await waitJob(base, slowId, (j) => j.status === 'cancelled', 8000);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.progress.stopped, true);
  assert.ok(cancelled.completed < cancelled.total);

  // 3) 取消后可重试：把书源改为快速失败契约源，重试只重跑未完成项并成功结束
  store.updateSource(slowRow.id, invalidSource('慢站点-已改坏'));
  const retried = await reqJson(base, `/api/jobs/${slowId}/retry`, { method: 'POST', body: {} });
  assert.equal(retried.status, 200);
  assert.equal(retried.body.data.job.status === 'queued' || retried.body.data.job.status === 'running' || retried.body.data.job.status === 'succeeded', true);
  const afterRetry = await waitJob(base, slowId);
  assert.equal(afterRetry.status, 'succeeded');
  assert.equal(afterRetry.attempts, 1);
  assert.equal(afterRetry.items[0].attempts, 2, '重试应重新计入尝试次数');
  assert.equal(afterRetry.items[0].result.error_type, 'CONTRACT_INVALID');

  // 4) 终态任务可删除；清理接口按条件删除历史任务
  const del = await reqJson(base, `/api/jobs/${jobId}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal(del.body.data.deleted, true);
  const gone = await reqJson(base, `/api/jobs/${jobId}`);
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error.code, 'JOB_NOT_FOUND');
  const cleaned = await reqJson(base, '/api/jobs/cleanup', { method: 'POST', body: { olderThanDays: 0, keepLatest: 0 } });
  assert.equal(cleaned.status, 200);
  assert.ok(cleaned.body.data.removed >= 1);
  const afterClean = await reqJson(base, '/api/jobs?limit=100');
  assert.equal(afterClean.body.data.jobs.some((j) => j.id === slowId), false);
});

test('Job API：服务重启后自动恢复遗留 running 任务且只写一次', async (t) => {
  const tmp = tmpDir();
  t.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} });
  const dbPath = path.join(tmp, 'restart-server.sqlite');
  const store1 = new LibraryStore(dbPath, { autoBackup: false });
  const row = store1.upsert({ source: invalidSource('重启恢复源') });
  const jm = new JobManager(store1);
  const job = jm.createJob({
    type: 'validate',
    payload: { scope: 'selected', days: 3, workers: 1, timeoutMs: 5000, scriptProbe: false, preserveSuccess: true },
    items: [{ key: 'source-' + row.id, label: row.name, payload: { source_id: row.id } }],
    workers: 1,
  });
  const now = new Date().toISOString();
  store1.withTransaction(() => {
    store1.db.prepare("UPDATE jobs SET status='running', started_at=? WHERE id=?").run(now, job.id);
    store1.db.prepare("UPDATE job_items SET status='running', attempts=1, updated_at=? WHERE job_id=?").run(now, job.id);
  });
  store1.close();

  // 重启：新 Store + 新 Server（createApp 自动 recover 未完成任务）
  const store2 = new LibraryStore(dbPath, { autoBackup: false, backupBeforeMigration: false });
  const web2 = createServer(store2, { logger: () => {} });
  const port = await listen(web2);
  t.after(async () => { try { await closeServer(web2); } catch (_) {} try { store2.close(); } catch (_) {} });
  const base = `http://127.0.0.1:${port}`;
  const recovered = await waitJob(base, job.id);
  assert.equal(recovered.status, 'succeeded');
  assert.equal(recovered.completed, 1);
  assert.equal(recovered.failed, 1);
  assert.equal(recovered.items[0].status, 'done');
  assert.equal(recovered.items[0].result.error_type, 'CONTRACT_INVALID');
  assert.equal(recovered.items[0].attempts, 2, '恢复后 running 项重置并重跑一次');
  // 幂等校验：该行只记录了一次校验结果（last_checked_at 更新且库中仍只有 1 条）
  assert.equal(store2.stats().total, 1);
  assert.ok(store2.get(row.id).last_checked_at);
  assert.equal(store2.get(row.id).verdict, 'invalid');
  assert.equal(store2.db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE status IN (\'queued\',\'running\')').get().c, 0);
});

test('启动恢复失败：默认输出错误日志、标记降级并拒绝新任务（503 SERVICE_DEGRADED）', async (t) => {
  const tmp = tmpDir();
  t.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} });

  // 1) 未传 logger 时必须输出错误日志（console.error 兜底）
  const tmp1 = tmpDir();
  t.after(() => { try { fs.rmSync(tmp1, { recursive: true, force: true }); } catch (_) {} });
  const storeNoLogger = new LibraryStore(path.join(tmp1, 'no-logger.sqlite'), { autoBackup: false });
  const origWithTx = storeNoLogger.withTransaction.bind(storeNoLogger);
  let failedOnce = false;
  storeNoLogger.withTransaction = (fn, o) => {
    if (!failedOnce) { failedOnce = true; throw new Error('模拟任务恢复时数据库错误'); }
    return origWithTx(fn, o);
  };
  const origError = console.error;
  const errLines = [];
  console.error = (...args) => { errLines.push(args.map(String).join(' ')); };
  let appNoLogger;
  try {
    const { createApp } = require('../server');
    appNoLogger = createApp(storeNoLogger, { logger: undefined });
  } finally {
    console.error = origError;
  }
  t.after(() => { try { storeNoLogger.close(); } catch (_) {} });
  assert.equal(appNoLogger.degraded, true);
  assert.deepEqual(appNoLogger.degradedReasons, ['JOB_RECOVERY_FAILED']);
  assert.match(appNoLogger.recoveryError, /模拟任务恢复时数据库错误/);
  assert.ok(errLines.some((line) => /启动恢复失败/.test(line) && /JOB_RECOVERY_FAILED/.test(line)), '未传 logger 时也应默认输出错误日志');

  // 2) 服务以该降级 app 运行：/api/meta 显式暴露降级状态，新任务被拒绝
  const store = new LibraryStore(path.join(tmp, 'degraded.sqlite'), { autoBackup: false });
  const origTx = store.withTransaction.bind(store);
  let failRecovery = true;
  store.withTransaction = (fn, o) => {
    if (failRecovery) { failRecovery = false; throw new Error('模拟任务恢复失败'); }
    return origTx(fn, o);
  };
  const logs = [];
  const web = createServer(store, { logger: (line) => logs.push(line) });
  t.after(async () => { try { await closeServer(web); } catch (_) {} try { store.close(); } catch (_) {} });
  assert.equal(web.app.degraded, true);
  assert.ok(logs.some((line) => /启动恢复失败/.test(line) && /模拟任务恢复失败/.test(line)), '传入 logger 时必须记录恢复失败');
  const port = await listen(web);
  const base = `http://127.0.0.1:${port}`;
  const meta = await reqJson(base, '/api/meta');
  assert.equal(meta.status, 200);
  assert.equal(meta.body.data.degraded, true);
  assert.deepEqual(meta.body.data.degraded_reasons, ['JOB_RECOVERY_FAILED']);
  assert.match(meta.body.data.recovery_error, /模拟任务恢复失败/);

  const row = store.upsert({ source: invalidSource('降级拒绝源') });
  const rejected = await reqJson(base, '/api/jobs', {
    method: 'POST', body: { type: 'validate', scope: 'selected', ids: [row.id], workers: 1, idempotencyKey: 'idem-degraded-1' },
  });
  assert.equal(rejected.status, 503);
  assert.equal(rejected.body.success, false);
  assert.equal(rejected.body.error.code, 'SERVICE_DEGRADED');
  const rejectedLegacy = await reqJson(base, '/api/library/validate', {
    method: 'POST', body: { scope: 'selected', ids: [row.id], workers: 1 },
  });
  assert.equal(rejectedLegacy.status, 503);
  assert.equal(rejectedLegacy.body.error.code, 'SERVICE_DEGRADED');
  // 元数据/读取类接口仍可用，便于排障
  const listed = await reqJson(base, '/api/library');
  assert.equal(listed.status, 200);
});

test('Backup API：手动备份/列表/校验、恢复二次确认与安全备份、损坏备份保护、保留清理、周期接口与路径穿越拦截', async (t) => {
  const { store, base } = await setup(t, { storeOpts: { autoBackup: true } });
  const a = store.upsert({ source: sample('b1') });
  const b = store.upsert({ source: sample('b2') });

  const created = await reqJson(base, '/api/backup', { method: 'POST', body: { reason: 'api-test', triggerOp: 'test' } });
  assert.equal(created.status, 200);
  assert.equal(created.body.success, true);
  const backup = created.body.data.backup;
  assert.ok(backup && backup.filename);
  assert.equal(backup.integrity, 'ok');
  assert.equal(backup.counts.book_sources, 2);
  assert.ok(fs.existsSync(backup.path));

  const list = await reqJson(base, '/api/backup');
  assert.equal(list.body.data.count >= 1, true);
  assert.ok(list.body.data.backups.some((x) => x.filename === backup.filename));
  const verified = await reqJson(base, '/api/backup/verify', { method: 'POST', body: { filename: backup.filename } });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.data.ok, true);

  // 增加一条后：未确认恢复必须拒绝且数据不变
  store.upsert({ source: sample('b3') });
  assert.equal(store.stats().total, 3);
  const noConfirm = await reqJson(base, '/api/backup/restore', { method: 'POST', body: { filename: backup.filename } });
  assert.equal(noConfirm.status, 400);
  assert.equal(noConfirm.body.success, false);
  assert.equal(noConfirm.body.error.code, 'RESTORE_CONFIRM_REQUIRED');
  assert.equal(store.stats().total, 3);

  // 确认恢复：回到 2 条并生成安全备份
  const restored = await reqJson(base, '/api/backup/restore', { method: 'POST', body: { filename: backup.filename, confirm: true } });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.restored_from, backup.filename);
  assert.equal(restored.body.data.book_sources, 2);
  assert.equal(store.stats().total, 2);
  assert.equal(store.get(a.id).name, '源b1');
  assert.equal(store.get(b.id).name, '源b2');
  assert.ok(restored.body.data.safety_backup);
  const afterRestoreList = await reqJson(base, '/api/backup');
  assert.ok(afterRestoreList.body.data.backups.some((x) => x.filename === restored.body.data.safety_backup));
  assert.equal(store.verifyBackup(restored.body.data.safety_backup).ok, true);

  // 损坏备份：verify 返回 ok=false，恢复 400 BACKUP_CORRUPTED 且当前库不变
  const corruptName = 'backup-20200101000000000-corrupt-000000.sqlite';
  const corruptPath = path.join(store.backupDir, corruptName);
  fs.writeFileSync(corruptPath, 'corrupted-backup-content');
  const badVerify = await reqJson(base, '/api/backup/verify', { method: 'POST', body: { filename: corruptName } });
  assert.equal(badVerify.status, 200);
  assert.equal(badVerify.body.data.ok, false);
  const badRestore = await reqJson(base, '/api/backup/restore', { method: 'POST', body: { filename: corruptName, confirm: true } });
  assert.equal(badRestore.status, 400);
  assert.equal(badRestore.body.error.code, 'BACKUP_CORRUPTED');
  assert.equal(store.stats().total, 2);
  fs.unlinkSync(corruptPath);

  // 路径穿越拦截
  const traversal = await reqJson(base, '/api/backup/restore', { method: 'POST', body: { filename: '../library.sqlite', confirm: true } });
  assert.equal(traversal.status, 400);
  assert.equal(traversal.body.error.code, 'BACKUP_PATH_INVALID');
  assert.equal(store.stats().total, 2);

  // 保留策略清理 + 周期备份接口
  await reqJson(base, '/api/backup', { method: 'POST', body: { reason: 'keep-test' } });
  const pruned = await reqJson(base, '/api/backup/prune', { method: 'POST', body: { keep: 1 } });
  assert.equal(pruned.status, 200);
  assert.ok(pruned.body.data.removed.length >= 1);
  assert.equal(pruned.body.data.backups.length, 1);
  assert.equal(pruned.body.data.backups[0].integrity, 'ok');
  const periodic = await reqJson(base, '/api/backup/periodic', { method: 'POST', body: { intervalHours: 24 } });
  assert.equal(periodic.status, 200);
  assert.equal(periodic.body.data.created, false);
  assert.equal(periodic.body.data.reason, 'not_due');
  assert.ok(periodic.body.data.due_at);
});
