'use strict';
/** TASK-A：前端接入持久化任务与备份恢复 —— API 契约与前端接入回归 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../../db/store');
const { createServer } = require('../server');

const PUBLIC = path.join(__dirname, '..', 'public');
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) => new Promise((resolve) => server.close(resolve));

async function req(port, pathname, body, method) {
  const m = method || (body === undefined ? 'GET' : 'POST');
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, m === 'GET' ? { method: m } : {
    method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
  });
  return { status: resp.status, data: await resp.json() };
}

test('前端已接入 /api/jobs、/api/backup、/api/meta 与恢复二次确认', () => {
  const ops = fs.readFileSync(path.join(PUBLIC, 'js', 'ops.js'), 'utf-8');
  const main = fs.readFileSync(path.join(PUBLIC, 'js', 'main.js'), 'utf-8');
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf-8');
  for (const ep of ['/api/jobs', '/api/backup', '/api/meta']) assert.ok(ops.includes(ep), ep);
  assert.ok(ops.includes('RESTORE') && ops.includes('confirm: true'));
  assert.ok(ops.includes('setInterval') && ops.includes('cancel') && ops.includes('retry'));
  assert.ok(main.includes('./ops.js') && main.includes('initOps'));
  assert.ok(html.includes('id="view-ops"') && html.includes('id="restore-modal"'));
});

test('持久化任务与备份恢复端到端契约（含刷新重连与二次确认）', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-ops-'));
  const dbPath = path.join(tmp, 'library.sqlite');
  const store = new LibraryStore(dbPath, { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  const port = await listen(web);
  t.after(async () => { await closeServer(web); store.close?.(); fs.rmSync(tmp, { recursive: true, force: true }); });

  const meta = await req(port, '/api/meta');
  assert.equal(meta.status, 200);
  assert.ok(Array.isArray(meta.data.data.features));
  assert.ok(meta.data.data.features.includes('jobs') && meta.data.data.features.includes('backups'));

  // 异步任务提交（空 items 避免外网），幂等重放与刷新重连
  const created = await req(port, '/api/jobs', { type: 'validate', scope: 'selected', ids: [], idempotencyKey: 'ops-test-1' });
  assert.equal(created.status, 202);
  const jobId = created.data.data.job.id;
  const replay = await req(port, '/api/jobs', { type: 'validate', scope: 'selected', ids: [], idempotencyKey: 'ops-test-1' });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.data.deduped, true);
  assert.equal(replay.data.data.job.id, jobId);

  const listed = await req(port, '/api/jobs?limit=50');
  assert.equal(listed.status, 200);
  assert.ok(listed.data.data.jobs.some((j) => j.id === jobId));
  const detail = await req(port, '/api/jobs/' + encodeURIComponent(jobId));
  assert.equal(detail.status, 200);
  assert.equal(detail.data.data.job.id, jobId);

  // 取消 / 重试端点存在且契约一致（终态任务 cancel 返回 409，不崩溃）
  const cancel = await req(port, `/api/jobs/${encodeURIComponent(jobId)}/cancel`, {});
  assert.ok([200, 409].includes(cancel.status));

  // 备份创建、列表、校验、清理
  const bk = await req(port, '/api/backup', { reason: 'ops-test', triggerOp: 'ops-test' });
  assert.equal(bk.status, 200);
  const filename = bk.data.data.backup.filename;
  const list = await req(port, '/api/backup');
  assert.ok(list.data.data.backups.some((b) => b.filename === filename));
  const verify = await req(port, '/api/backup/verify', { filename });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.data.ok, true);
  const prune = await req(port, '/api/backup/prune', {});
  assert.equal(prune.status, 200);

  // 恢复必须二次确认：无 confirm 被拒绝，confirm=true 放行
  const denied = await req(port, '/api/backup/restore', { filename, confirm: false });
  assert.equal(denied.status, 400);
  const restored = await req(port, '/api/backup/restore', { filename, confirm: true });
  assert.equal(restored.status, 200);
});
