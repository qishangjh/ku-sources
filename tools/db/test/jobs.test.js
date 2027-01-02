'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../store');
const { JobManager } = require('../jobs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function tmpDir(prefix = 'booksource-jobs-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
async function waitUntil(fn, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(20);
  }
  throw new Error('waitUntil timeout');
}

test('JobManager 生命周期：持久化字段、并发上限、成功计数、幂等键与历史清理', async () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'jobs.sqlite'), { autoBackup: false });
  try {
    let active = 0, maxActive = 0;
    const jm = new JobManager(store, { maxConcurrent: 2 });
    jm.registerHandler('demo', {
      async processItem(item, job, ctx) {
        active += 1; maxActive = Math.max(maxActive, active);
        await sleep(25);
        active -= 1;
        const r = { key: item.key, value: item.payload.v };
        ctx.completeItem(r, { success: item.payload.ok !== false, brief: { key: item.key, ok: item.payload.ok !== false } });
        return r;
      },
    });
    const items = ['a', 'b', 'c', 'd'].map((k) => ({ key: k, label: '项-' + k, payload: { v: k, ok: k !== 'c' } }));
    const job = jm.createJob({ type: 'demo', payload: { tag: 1 }, items, workers: 2, idempotencyKey: 'idem-1' });
    assert.match(job.id, /^job-/);
    assert.equal(job.status, 'queued');
    assert.equal(job.total, 4);
    assert.ok(job.created_at);
    const dup = jm.createJob({ type: 'demo', items, idempotencyKey: 'idem-1' });
    assert.equal(dup.deduped, true);
    assert.equal(dup.id, job.id, '幂等键应返回同一任务');
    jm.enqueue(job.id);
    const done = await jm.waitForJob(job.id, { timeoutMs: 5000 });
    assert.equal(done.status, 'succeeded');
    assert.equal(done.completed, 4);
    assert.equal(done.success, 3);
    assert.equal(done.failed, 1);
    assert.equal(done.current_item, null);
    assert.ok(done.started_at && done.finished_at);
    assert.ok(maxActive <= 2, '并发数不得超过 workers/上限: ' + maxActive);
    const full = jm.getJob(job.id, { withItems: true });
    assert.equal(full.items.length, 4);
    assert.ok(full.items.every((it) => it.status === 'done' && it.result));
    assert.equal(full.items.find((it) => it.key === 'c').success, false);
    assert.equal(full.payload.tag, 1);
    assert.equal(jm.hasActiveJob('demo'), false);
    assert.equal(jm.getLatestJob({ type: 'demo' }).id, job.id);
    const listed = jm.listJobs({ type: 'demo', status: 'succeeded' });
    assert.ok(listed.total >= 1);
    assert.ok(listed.jobs.some((j) => j.id === job.id));
    assert.equal(jm.listJobs({ type: 'demo', status: ['failed', 'cancelled'] }).jobs.some((j) => j.id === job.id), false);

    // 历史清理：保留最新 1 个，其余终态任务删除
    const job2 = jm.createJob({ type: 'demo', items: [{ key: 'x', payload: { v: 'x' } }] });
    jm.enqueue(job2.id); await jm.waitForJob(job2.id, { timeoutMs: 5000 });
    const cleaned = jm.cleanupJobs({ olderThanDays: 0, keepLatest: 1, statuses: ['succeeded'] });
    assert.ok(cleaned.removed >= 1);
    const remain = jm.listJobs({ type: 'demo', limit: 100 }).jobs;
    assert.equal(remain.some((j) => j.id === job.id), false);
    assert.equal(remain.some((j) => j.id === job2.id), true, 'keepLatest 应保留最新任务');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('JobManager 失败与重试：只重跑未完成项，已完成项不重复执行', async () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'retry.sqlite'), { autoBackup: false });
  try {
    const calls = {};
    const jm = new JobManager(store, { maxConcurrent: 2 });
    jm.registerHandler('flaky', {
      processItem(item, job, ctx) {
        calls[item.key] = (calls[item.key] || 0) + 1;
        if (item.key === 'b' && calls[item.key] === 1) throw new Error('first-attempt-fail');
        ctx.completeItem({ key: item.key, attempt: item.attempts }, { success: true });
      },
    });
    const job = jm.createJob({
      type: 'flaky', items: ['a', 'b', 'c'].map((k) => ({ key: k, payload: {} })), workers: 2,
    });
    jm.enqueue(job.id);
    const failed = await jm.waitForJob(job.id, { timeoutMs: 5000 });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error.code, 'JOB_ITEM_FAILED');
    assert.equal(failed.success, 2);
    assert.equal(failed.failed, 1);
    assert.equal(jm.getJobItems(job.id).find((it) => it.key === 'b').status, 'failed');
    assert.equal(calls.a, 1); assert.equal(calls.b, 1); assert.equal(calls.c, 1);
    assert.equal(jm.getJobItems(job.id).filter((it) => it.status === 'done').length, 2);
    assert.throws(() => jm.retryJob('job-not-exist'), (e) => e.status === 404);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('JobManager 失败重试完整流程与取消（排队/运行中）及取消后重试', async () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'retry2.sqlite'), { autoBackup: false });
  try {
    const calls = {};
    const jm = new JobManager(store, { maxConcurrent: 1 });
    jm.registerHandler('flaky', {
      processItem(item, job, ctx) {
        calls[item.key] = (calls[item.key] || 0) + 1;
        if (item.key === 'b' && calls[item.key] === 1) throw new Error('first-attempt-fail');
        ctx.completeItem({ key: item.key, attempt: item.attempts }, { success: true });
      },
    });
    const job = jm.createJob({ type: 'flaky', items: ['a', 'b', 'c'].map((k) => ({ key: k, payload: {} })), workers: 2 });
    jm.enqueue(job.id);
    const failed = await jm.waitForJob(job.id, { timeoutMs: 5000 });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.success, 2);
    assert.equal(failed.failed, 1);
    assert.equal(calls.a, 1); assert.equal(calls.b, 1); assert.equal(calls.c, 1);

    const retried = jm.retryJob(job.id);
    assert.equal(retried.status, 'queued');
    assert.equal(retried.attempts, 1);
    const done = await jm.waitForJob(job.id, { timeoutMs: 5000 });
    assert.equal(done.status, 'succeeded');
    assert.equal(done.completed, 3);
    assert.equal(done.success, 3);
    assert.equal(done.failed, 0);
    assert.equal(calls.b, 2, '仅失败项重跑一次');
    assert.equal(calls.a, 1, '已完成项不得重跑');
    assert.equal(calls.c, 1, '已完成项不得重跑');
    assert.equal(jm.getJobItems(job.id).find((it) => it.key === 'b').attempts, 2);

    // 取消：运行中 + 排队中
    let slowMode = true;
    jm.registerHandler('slow', {
      async processItem(item, job, ctx) {
        if (slowMode && item.payload.slow) {
          await new Promise((resolve, reject) => {
            const t = setTimeout(resolve, 5000);
            ctx.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
          });
        }
        if (ctx.signal.aborted) return null;
        ctx.completeItem({ key: item.key }, { success: true });
      },
    });
    const slow = jm.createJob({ type: 'slow', items: [{ key: 's1', payload: { slow: true } }, { key: 's2', payload: { slow: true } }], workers: 1 });
    jm.enqueue(slow.id);
    await waitUntil(() => jm.getJob(slow.id).status === 'running');
    await waitUntil(() => jm.getJobItems(slow.id).some((it) => it.status === 'running'));
    const queued = jm.createJob({ type: 'slow', items: [{ key: 'q1', payload: {} }, { key: 'q2', payload: {} }], workers: 1 });
    jm.enqueue(queued.id);
    assert.equal(jm.getJob(queued.id).status, 'queued');
    const cq = jm.cancelJob(queued.id);
    assert.equal(cq.changed, true);
    assert.equal(jm.getJob(queued.id).status, 'cancelled');
    assert.ok(jm.getJobItems(queued.id).every((it) => it.status === 'cancelled'), '排队任务取消后未开始项应为 cancelled');
    const cs = jm.cancelJob(slow.id);
    assert.equal(cs.changed, true);
    assert.equal(cs.stopping, true);
    const cancelled = await jm.waitForJob(slow.id, { timeoutMs: 5000 });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.progress.stopped, true);
    assert.ok(cancelled.completed < cancelled.total, '取消后不应完成全部任务项');
    assert.ok(jm.getJobItems(slow.id).every((it) => it.status === 'cancelled'));
    assert.equal(jm.hasActiveJob(), false);
    // 取消后的任务可重试（切换为快速模式）
    slowMode = false;
    jm.retryJob(slow.id);
    const rerun = await jm.waitForJob(slow.id, { timeoutMs: 5000 });
    assert.equal(rerun.status, 'succeeded');
    assert.equal(rerun.completed, 2);
    assert.equal(rerun.success, 2);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('服务重启恢复：未完成任务续跑、已完成项跳过、业务写入幂等不重复', async () => {
  const tmp = tmpDir();
  const dbPath = path.join(tmp, 'restart.sqlite');
  let store = new LibraryStore(dbPath, { autoBackup: false });
  let jobId;
  try {
    store.db.exec('CREATE TABLE writes (item_key TEXT PRIMARY KEY, payload TEXT NOT NULL)');
    const jm1 = new JobManager(store, { maxConcurrent: 1 });
    const job = jm1.createJob({
      type: 'write', items: [
        { key: 'a', payload: { v: 'A' } }, { key: 'b', payload: { v: 'B' } }, { key: 'c', payload: { v: 'C' } },
      ], workers: 1,
    });
    jobId = job.id;
    // 手工模拟进程在 b 执行中崩溃：a 已完成并写入业务表，b running，c pending
    const now = new Date().toISOString();
    store.withTransaction(() => {
      store.db.prepare("UPDATE jobs SET status='running', started_at=?, completed=1, success=1, failed=0, current_item='项-b' WHERE id=?").run(now, jobId);
      store.db.prepare("UPDATE job_items SET status='done', success=1, result_json=?, updated_at=? WHERE job_id=? AND item_key='a'").run(JSON.stringify({ key: 'a', v: 'A' }), now, jobId);
      store.db.prepare("UPDATE job_items SET status='running', attempts=1, updated_at=? WHERE job_id=? AND item_key='b'").run(now, jobId);
      store.db.prepare('INSERT INTO writes (item_key, payload) VALUES (?, ?)').run('a', 'A');
    });
  } finally { store.close(); }

  // 模拟重启：重新打开数据库、新 JobManager、注册处理器后 recover()
  store = new LibraryStore(dbPath, { autoBackup: false, backupBeforeMigration: false });
  try {
    const processed = [];
    const jm2 = new JobManager(store, { maxConcurrent: 1 });
    jm2.registerHandler('write', {
      processItem(item, job, ctx) {
        processed.push(item.key);
        store.withTransaction(() => {
          const exists = store.db.prepare('SELECT 1 AS x FROM writes WHERE item_key=?').get(item.key);
          if (exists) throw new Error('duplicate write for ' + item.key);
          store.db.prepare('INSERT INTO writes (item_key, payload) VALUES (?, ?)').run(item.key, item.payload.v);
          ctx.completeItem({ key: item.key, v: item.payload.v }, { success: true });
        });
      },
    });
    const recovered = jm2.recover();
    assert.deepEqual(recovered, [jobId]);
    const done = await jm2.waitForJob(jobId, { timeoutMs: 5000 });
    assert.equal(done.status, 'succeeded');
    assert.equal(done.total, 3);
    assert.equal(done.completed, 3);
    assert.equal(done.success, 3);
    assert.deepEqual(processed, ['b', 'c'], '已完成项 a 不得重跑');
    const rows = store.db.prepare('SELECT item_key, payload FROM writes ORDER BY item_key').all();
    assert.deepEqual(rows.map((r) => [r.item_key, r.payload]), [['a', 'A'], ['b', 'B'], ['c', 'C']]);
    const items = jm2.getJobItems(jobId);
    assert.equal(items.find((i) => i.key === 'a').result.v, 'A', '已完成项结果保留');
    assert.equal(items.find((i) => i.key === 'b').attempts, 2);
    // 再次 recover 不得重复入队或重置已完成任务
    assert.deepEqual(jm2.recover(), []);
    assert.equal(jm2.getJob(jobId).status, 'succeeded');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('重启恢复：apply_merge 的 merged 中间态只补后续步骤，不重复合并；取消标记的遗留任务安全终结', async () => {
  const tmp = tmpDir();
  const dbPath = path.join(tmp, 'merged.sqlite');
  let store = new LibraryStore(dbPath, { autoBackup: false });
  let mergeJobId;
  let cancelledJobId;
  try {
    const jm1 = new JobManager(store, { maxConcurrent: 1 });
    mergeJobId = jm1.createJob({ type: 'merge-like', items: [{ key: 'g0', payload: {} }], workers: 1 }).id;
    cancelledJobId = jm1.createJob({ type: 'merge-like', items: [{ key: 'g1', payload: {} }], workers: 1 }).id;
    const now = new Date().toISOString();
    store.withTransaction(() => {
      store.db.prepare("UPDATE jobs SET status='running', started_at=? WHERE id=?").run(now, mergeJobId);
      store.db.prepare("UPDATE job_items SET status='merged', success=NULL, result_json=?, updated_at=? WHERE job_id=? AND item_key='g0'")
        .run(JSON.stringify({ phase: 'merged', merge: { kept_id: 7 }, entry: { group_index: 0, validated: false } }), now, mergeJobId);
      store.db.prepare("UPDATE jobs SET status='running', cancel_requested=1, started_at=? WHERE id=?").run(now, cancelledJobId);
      store.db.prepare("UPDATE job_items SET status='pending', updated_at=? WHERE job_id=?").run(now, cancelledJobId);
    });
  } finally { store.close(); }

  store = new LibraryStore(dbPath, { autoBackup: false, backupBeforeMigration: false });
  try {
    const seen = [];
    const jm2 = new JobManager(store, { maxConcurrent: 1 });
    jm2.registerHandler('merge-like', {
      activeStatuses: ['pending', 'merged'],
      async processItem(item, job, ctx) {
        seen.push({ key: item.key, status: item.status, phase: item.result && item.result.phase });
        if (item.status === 'merged') {
          // 第二次步骤：只补校验并完成，不重复执行合并
          ctx.completeItem({ group_index: 0, validated: true, resumed_from: 'merged' }, { success: true });
        } else {
          ctx.completeItem({ group_index: 1, validated: true }, { success: true });
        }
      },
    });
    const recovered = jm2.recover();
    assert.equal(recovered.includes(mergeJobId), true);
    assert.equal(recovered.includes(cancelledJobId), false, '带取消标记的遗留任务应直接终结不再入队');
    const cancelled = jm2.getJob(cancelledJobId);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.progress.stopped, true);
    assert.ok(jm2.getJobItems(cancelledJobId).every((it) => it.status === 'cancelled'));
    const done = await jm2.waitForJob(mergeJobId, { timeoutMs: 5000 });
    assert.equal(done.status, 'succeeded');
    assert.deepEqual(seen, [{ key: 'g0', status: 'merged', phase: 'merged' }], '重启后应直接进入 merged 项的补校验阶段');
    const item = jm2.getJobItems(mergeJobId)[0];
    assert.equal(item.status, 'done');
    assert.equal(item.success, true);
    assert.deepEqual(item.result, { group_index: 0, validated: true, resumed_from: 'merged' });
    assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM jobs WHERE status IN ('queued','running')").get().c, 0);
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('completeItem 幂等保护：重复调用不会重复计数', async () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'idem.sqlite'), { autoBackup: false });
  try {
    const jm = new JobManager(store, { maxConcurrent: 1 });
    jm.registerHandler('double', {
      processItem(item, job, ctx) {
        const first = ctx.completeItem({ ok: 1 }, { success: true });
        const second = ctx.completeItem({ ok: 2 }, { success: true });
        assert.equal(first, true);
        assert.equal(second, false);
      },
    });
    const job = jm.createJob({ type: 'double', items: [{ key: 'x', payload: {} }] });
    jm.enqueue(job.id);
    const done = await jm.waitForJob(job.id, { timeoutMs: 5000 });
    assert.equal(done.status, 'succeeded');
    assert.equal(done.completed, 1);
    assert.equal(done.success, 1);
    assert.equal(done.failed, 0);
    assert.deepEqual(jm.getJobItems(job.id)[0].result, { ok: 1 }, '二次完成不得覆盖首次结果');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('progress.recent 紧凑存储：只保留渲染字段，不落库 log_md/prompt_md 等大字段', async () => {
  const tmp = tmpDir();
  const store = new LibraryStore(path.join(tmp, 'recent.sqlite'), { autoBackup: false });
  try {
    const jm = new JobManager(store, { maxConcurrent: 1 });
    const big = 'x'.repeat(5000);
    jm.registerHandler('compact', {
      processItem(item, job, ctx) {
        const brief = {
          id: item.payload.source_id, name: '书源A', url: 'https://example.com', type: 0, type_label: '小说',
          group_name: '综合书源,未通过:搜索失效', successful: false, error_type: 'PARTIAL_CHAIN',
          error_label: '部分链路失败（搜索）', failed_stages: ['搜索'], verdict: 'rule_mismatch', disposition: 'REVIEW',
          diagnostic: null, notes: '备注', template: 'tpl', identity_key: 'k', origin: 'test',
          success_label: '历史基线成功', log_md: big, prompt_md: big,
        };
        ctx.completeItem(brief, { success: false, brief });
      },
    });
    const job = jm.createJob({ type: 'compact', items: [{ key: 'a', label: '书源A', payload: { source_id: 1 } }] });
    jm.enqueue(job.id);
    await jm.waitForJob(job.id, { timeoutMs: 5000 });
    const progress = jm.getJob(job.id).progress;
    assert.equal(progress.recent.length, 1);
    const r = progress.recent[0];
    assert.equal(r.id, 1);
    assert.equal(r.group_name, '综合书源,未通过:搜索失效');
    assert.equal(r.error_label, '部分链路失败（搜索）');
    assert.equal(r.ok, false);
    assert.equal(r.log_md, undefined, 'recent 不应写入 log_md');
    assert.equal(r.prompt_md, undefined, 'recent 不应写入 prompt_md');
    assert.equal(r.notes, undefined, 'recent 不应写入备注等非渲染字段');
    assert.ok(JSON.stringify(progress.recent).length < 2000, 'recent 应为紧凑结构');
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
