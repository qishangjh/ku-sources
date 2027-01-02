'use strict';
/**
 * 持久化 Job Manager（SQLite）。
 *
 * 能力：
 * - 任务持久化：job id / 类型 / 状态 queued|running|succeeded|failed|cancelled / 创建/开始/结束时间 /
 *   total/completed/success/failed / 当前执行项 / 错误 / 结果 / 进度。
 * - 任务项持久化 job_items：逐项状态、结果与错误；任务恢复时跳过已完成项，仅重跑未完成项。
 * - 原子幂等：handler 在 processItem 内通过 ctx.completeItem() 在同一个 SQLite 事务中完成「业务写入 + 标记项完成」，
 *   服务重启不会重复写入或重复合并（apply_merge 另有 merged 中间态，重启只补校验不重复合并）。
 * - 取消（queued 直接取消；running 通知 AbortController 并保留已完成项）、失败重试、并发数控制、
 *   重启恢复、历史查询与清理。
 */
const crypto = require('node:crypto');
const { mapWithConcurrency } = require('./pool');

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
const BIGINT_LIKE = /^\d+$/;

function nowIso() { return new Date().toISOString(); }
function parseJson(text, fallback = null) {
  if (text === null || text === undefined || text === '') return fallback;
  try { return JSON.parse(text); } catch (_) { return fallback; }
}

// 进度 recent 只保留表格实时合并所需字段，避免完整 brief / 日志被反复写入 progress_json（原实现可达 ~90KB/次）
const RECENT_FIELDS = [
  'group_name', 'successful', 'error_type', 'error_label', 'failed_stages',
  'verdict', 'disposition', 'last_checked_at', 'last_validated_at', 'all_four_pass',
  'success_origin', 'success_basis', 'success_label', 'baseline_protected', 'diagnostic',
];
const RECENT_MAX = 30;
function compactRecent(obj, fallbackId, fallbackName, success, result) {
  const src = (obj && typeof obj === 'object' && (obj.library || obj.item)) || (obj && typeof obj === 'object' ? obj : {});
  const out = {
    id: src.id ?? fallbackId ?? null,
    name: src.name || fallbackName || '',
    ok: Boolean(success),
    error_label: success ? null : (src.error_label || (result && (result.error_label || result.error || null)) || null),
  };
  for (const k of RECENT_FIELDS) {
    if (src[k] !== undefined) out[k] = src[k];
  }
  return out;
}

class JobManager {
  constructor(store, { maxConcurrent = 2, logger = null } = {}) {
    this.store = store;
    this.maxConcurrent = Math.max(1, Math.min(16, Number(maxConcurrent) || 2));
    this.logger = logger;
    this.handlers = new Map();
    this.active = new Map(); // jobId -> { controller, promise }
    this.queue = [];
    this.queued = new Set();
    this.waiters = new Map(); // jobId -> Set<resolve>
    this._pumping = false;
  }

  get db() { return this.store.db; }

  /** 复用 store 的预编译语句缓存，减少逐项处理时的 SQL 编译开销。 */
  _p(sql) {
    return this.store && typeof this.store._prepare === 'function' ? this.store._prepare(sql) : this.db.prepare(sql);
  }

  registerHandler(type, handler) {
    if (!handler || typeof handler.processItem !== 'function') throw new Error('handler 需要提供 processItem(item, job, ctx)');
    this.handlers.set(type, handler);
  }

  _itemRowToObj(row) {
    if (!row) return null;
    return {
      id: row.id, job_id: row.job_id, seq: row.seq, key: row.item_key, label: row.label,
      status: row.status, success: row.success === null || row.success === undefined ? null : Boolean(row.success),
      payload: parseJson(row.payload_json, {}), result: parseJson(row.result_json, null),
      error: row.error || null, attempts: row.attempts, updated_at: row.updated_at,
    };
  }

  _jobRowToObj(row) {
    if (!row) return null;
    return {
      id: row.id, type: row.type, status: row.status,
      created_at: row.created_at, started_at: row.started_at, finished_at: row.finished_at,
      total: row.total, completed: row.completed, success: row.success, failed: row.failed,
      current_item: row.current_item || null,
      error: parseJson(row.error_json, null),
      result: parseJson(row.result_json, null),
      payload: parseJson(row.payload_json, {}),
      progress: parseJson(row.progress_json, {}),
      workers: row.workers, attempts: row.attempts, max_attempts: row.max_attempts,
      cancel_requested: Boolean(row.cancel_requested),
      idempotency_key: row.idempotency_key || null,
      updated_at: row.updated_at,
    };
  }

  createJob({ type, payload = {}, items = [], workers = 1, maxAttempts = 1, idempotencyKey = null } = {}) {
    if (!type || typeof type !== 'string') throw new Error('createJob 需要 type');
    if (!Array.isArray(items)) throw new Error('items 必须是数组');
    const now = nowIso();
    return this.store.withTransaction(() => {
      if (idempotencyKey) {
        const existing = this._p('SELECT * FROM jobs WHERE idempotency_key=?').get(String(idempotencyKey));
        if (existing) {
          const job = this._jobRowToObj(existing);
          job.deduped = true;
          return job;
        }
      }
      const id = 'job-' + crypto.randomUUID();
      const normItems = [];
      const keys = new Set();
      items.forEach((raw, idx) => {
        const obj = raw && typeof raw === 'object' ? raw : { payload: raw };
        let key = obj.key !== undefined ? String(obj.key) : `item-${idx}`;
        if (!key || keys.has(key)) key = `${key || 'item'}-${idx}`;
        keys.add(key);
        normItems.push({
          seq: idx,
          key,
          label: String(obj.label ?? (obj.payload && (obj.payload.name || obj.payload.label)) ?? key).slice(0, 160),
          payload: obj.payload !== undefined ? obj.payload : obj,
        });
      });
      this._p(`
        INSERT INTO jobs (id, type, status, created_at, total, completed, success, failed,
          payload_json, progress_json, workers, attempts, max_attempts, cancel_requested, idempotency_key, updated_at)
        VALUES (?, ?, 'queued', ?, ?, 0, 0, 0, ?, '{}', ?, 0, ?, 0, ?, ?)
      `).run(
        id, type, now, normItems.length, JSON.stringify(payload || {}),
        Math.max(1, Math.min(8, Number(workers) || 1)), Math.max(1, Number(maxAttempts) || 1),
        idempotencyKey ? String(idempotencyKey) : null, now
      );
      const ins = this._p(`
        INSERT INTO job_items (job_id, seq, item_key, label, status, payload_json, attempts, updated_at)
        VALUES (?, ?, ?, ?, 'pending', ?, 0, ?)
      `);
      for (const it of normItems) ins.run(id, it.seq, it.key, it.label, JSON.stringify(it.payload), now);
      return this._jobRowToObj(this._p('SELECT * FROM jobs WHERE id=?').get(id));
    });
  }

  getJob(id, { withItems = false } = {}) {
    const row = this._p('SELECT * FROM jobs WHERE id=?').get(String(id || ''));
    const job = this._jobRowToObj(row);
    if (!job) return null;
    if (withItems) job.items = this.getJobItems(job.id);
    return job;
  }

  /** 按幂等键查询已创建任务（用于网络重试时在活动任务冲突检查之前直接返回原任务）。 */
  getJobByIdempotencyKey(idempotencyKey) {
    if (idempotencyKey === undefined || idempotencyKey === null || idempotencyKey === '') return null;
    const row = this._p('SELECT * FROM jobs WHERE idempotency_key=?').get(String(idempotencyKey));
    return this._jobRowToObj(row);
  }

  getJobItems(jobId, { statuses = null } = {}) {
    let rows;
    if (Array.isArray(statuses) && statuses.length) {
      const ph = statuses.map(() => '?').join(',');
      rows = this._p(`SELECT * FROM job_items WHERE job_id=? AND status IN (${ph}) ORDER BY seq ASC, id ASC`).all(String(jobId), ...statuses);
    } else {
      rows = this._p('SELECT * FROM job_items WHERE job_id=? ORDER BY seq ASC, id ASC').all(String(jobId));
    }
    return rows.map((r) => this._itemRowToObj(r));
  }

  listJobs({ type = null, status = null, limit = 50, offset = 0 } = {}) {
    const clauses = [];
    const params = [];
    if (type) { clauses.push('type=?'); params.push(String(type)); }
    if (status) {
      const list = Array.isArray(status) ? status : [status];
      clauses.push(`status IN (${list.map(() => '?').join(',')})`);
      params.push(...list.map(String));
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
    const total = this._p('SELECT COUNT(*) AS c FROM jobs ' + where).get(...params).c;
    const lim = Math.max(1, Math.min(200, Number(limit) || 50));
    const off = Math.max(0, Number(offset) || 0);
    const rows = this._p('SELECT * FROM jobs ' + where + ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?').all(...params, lim, off);
    return { jobs: rows.map((r) => this._jobRowToObj(r)), total, limit: lim, offset: off };
  }

  getLatestJob({ type = null, activeOnly = false } = {}) {
    const clauses = [];
    const params = [];
    if (type) { clauses.push('type=?'); params.push(String(type)); }
    if (activeOnly) clauses.push("status IN ('queued','running')");
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
    const row = this._p('SELECT * FROM jobs ' + where + ' ORDER BY created_at DESC, id DESC LIMIT 1').get(...params);
    return this._jobRowToObj(row);
  }

  hasActiveJob(types = null) {
    const arr = types ? (Array.isArray(types) ? types : [types]) : null;
    if (arr && arr.length) {
      const ph = arr.map(() => '?').join(',');
      return Boolean(this._p(`SELECT 1 AS x FROM jobs WHERE status IN ('queued','running') AND type IN (${ph}) LIMIT 1`).get(...arr));
    }
    return Boolean(this._p("SELECT 1 AS x FROM jobs WHERE status IN ('queued','running') LIMIT 1").get());
  }

  getActiveJob(types = null) {
    const arr = types ? (Array.isArray(types) ? types : [types]) : null;
    if (arr && arr.length) {
      const ph = arr.map(() => '?').join(',');
      const row = this._p(`SELECT * FROM jobs WHERE status IN ('queued','running') AND type IN (${ph}) ORDER BY created_at ASC, id ASC LIMIT 1`).get(...arr);
      return this._jobRowToObj(row);
    }
    const row = this._p("SELECT * FROM jobs WHERE status IN ('queued','running') ORDER BY created_at ASC, id ASC LIMIT 1").get();
    return this._jobRowToObj(row);
  }

  enqueue(id) {
    if (this.active.has(id) || this.queued.has(id)) return;
    this.queued.add(id);
    this.queue.push(id);
    this._pump();
  }

  _pump() {
    if (this._pumping) return;
    this._pumping = true;
    try {
      while (this.active.size < this.maxConcurrent && this.queue.length) {
        const id = this.queue.shift();
        this.queued.delete(id);
        const row = this._p('SELECT status FROM jobs WHERE id=?').get(id);
        if (!row || row.status !== 'queued') continue;
        this._startJob(id).catch((e) => {
          if (this.logger) this.logger('[jobs] unexpected start error: ' + (e.message || e));
        });
      }
    } finally {
      this._pumping = false;
    }
  }

  _resolveWaiters(jobId, job) {
    const set = this.waiters.get(jobId);
    if (!set) return;
    this.waiters.delete(jobId);
    for (const resolve of set) { try { resolve(job); } catch (_) {} }
  }

  waitForJob(id, { timeoutMs = 0 } = {}) {
    const job = this.getJob(id);
    if (!job) return Promise.reject(Object.assign(new Error('任务不存在：' + id), { status: 404, code: 'JOB_NOT_FOUND' }));
    if (TERMINAL.has(job.status)) return Promise.resolve(job);
    return new Promise((resolve, reject) => {
      let timer = null;
      const wrap = (j) => { if (timer) clearTimeout(timer); resolve(j); };
      if (!this.waiters.has(id)) this.waiters.set(id, new Set());
      this.waiters.get(id).add(wrap);
      if (Number(timeoutMs) > 0) {
        timer = setTimeout(() => {
          const set = this.waiters.get(id);
          if (set) set.delete(wrap);
          reject(Object.assign(new Error('等待任务完成超时'), { status: 408, code: 'JOB_WAIT_TIMEOUT' }));
        }, Number(timeoutMs));
      }
    });
  }

  cancelJob(id) {
    const job = this.getJob(id);
    if (!job) return null;
    if (TERMINAL.has(job.status)) return { job, changed: false };
    const now = nowIso();
    if (job.status === 'queued') {
      return this.store.withTransaction(() => {
        const cur = this._p('SELECT * FROM jobs WHERE id=?').get(String(id));
        if (!cur || TERMINAL.has(cur.status)) return { job: this._jobRowToObj(cur), changed: false };
        this._p("UPDATE jobs SET status='cancelled', cancel_requested=1, finished_at=?, updated_at=? WHERE id=?").run(now, now, id);
        this._p("UPDATE job_items SET status='cancelled', error='任务已取消', updated_at=? WHERE job_id=? AND status IN ('pending')").run(now, id);
        return { job: this.getJob(id), changed: true };
      });
    }
    // running：请求取消并中断在途执行
    const cur = this._p('SELECT * FROM jobs WHERE id=?').get(String(id));
    if (!cur) return null;
    const active = this.active.get(id);
    if (!active) {
      // 非本进程执行的遗留 running 任务：直接安全取消
      return this.store.withTransaction(() => {
        this._p("UPDATE jobs SET status='cancelled', cancel_requested=1, finished_at=?, current_item=NULL, updated_at=? WHERE id=?").run(now, now, id);
        this._p("UPDATE job_items SET status='cancelled', error='任务已取消', updated_at=? WHERE job_id=? AND status IN ('pending')").run(now, id);
        this._p("UPDATE jobs SET progress_json=? WHERE id=?").run(JSON.stringify({ ...(parseJson(cur.progress_json, {}) || {}), running: false, stopped: true, active: [] }), id);
        const done = this.getJob(id);
        this._resolveWaiters(id, done);
        return { job: done, changed: true };
      });
    }
    try { this._p('UPDATE jobs SET cancel_requested=1, updated_at=? WHERE id=?').run(now, id); } catch (_) {}
    try { active.controller.abort(); } catch (_) {}
    return { job: this.getJob(id), changed: true, stopping: true };
  }

  retryJob(id) {
    const now = nowIso();
    const res = this.store.withTransaction(() => {
      const row = this._p('SELECT * FROM jobs WHERE id=?').get(String(id));
      if (!row) throw Object.assign(new Error('任务不存在：' + id), { status: 404, code: 'JOB_NOT_FOUND' });
      if (!['failed', 'cancelled'].includes(row.status)) {
        throw Object.assign(new Error('仅 failed / cancelled 任务可以重试（当前：' + row.status + '）'), { status: 409, code: 'JOB_NOT_RETRYABLE' });
      }
      // 已完成项保留；未完成/失败/取消项重置；apply_merge 的 merged 中间态保留，避免重复合并
      const items = this._p('SELECT * FROM job_items WHERE job_id=?').all(id);
      const upd = this._p('UPDATE job_items SET status=?, success=NULL, result_json=? , error=NULL, updated_at=? WHERE id=?');
      for (const it of items) {
        if (it.status === 'done') continue;
        const result = parseJson(it.result_json, null);
        const phaseMerged = result && result.phase === 'merged';
        if (it.status === 'failed' || it.status === 'cancelled' || it.status === 'running' || it.status === 'pending') {
          upd.run(phaseMerged ? 'merged' : 'pending', it.result_json, now, it.id);
        }
      }
      const counts = this._recomputeCounts(id);
      this._p(`
        UPDATE jobs SET status='queued', started_at=NULL, finished_at=NULL, current_item=NULL,
          error_json=NULL, result_json=NULL, progress_json='{}', cancel_requested=0,
          attempts=attempts+1, completed=?, success=?, failed=?, updated_at=?
        WHERE id=?
      `).run(counts.completed, counts.success, counts.failed, now, id);
      return this.getJob(id);
    });
    this.enqueue(id);
    return res;
  }

  _recomputeCounts(jobId) {
    const rows = this._p('SELECT status, success FROM job_items WHERE job_id=?').all(jobId);
    let completed = 0, success = 0, failed = 0, merged = 0;
    for (const r of rows) {
      if (r.status === 'done') {
        completed += 1;
        if (r.success === 1) success += 1; else failed += 1;
      } else if (r.status === 'failed') {
        completed += 1;
        failed += 1;
      } else if (r.status === 'merged') {
        merged += 1;
      }
    }
    const total = rows.length;
    return { total, completed, success, failed, merged, pending: total - completed - merged };
  }

  cleanupJobs({ before = null, olderThanDays = 7, statuses = ['succeeded', 'failed', 'cancelled'], keepLatest = 0 } = {}) {
    const cutoff = before || new Date(Date.now() - (olderThanDays === 0 ? -1000 : Math.max(0, Number(olderThanDays) || 7) * 86400000)).toISOString();
    const st = (Array.isArray(statuses) ? statuses : [statuses]).filter((s) => TERMINAL.has(s));
    if (!st.length) return { removed: 0 };
    return this.store.withTransaction(() => {
      const ph = st.map(() => '?').join(',');
      let rows = this._p(`SELECT id, finished_at, created_at FROM jobs WHERE status IN (${ph}) ORDER BY COALESCE(finished_at, created_at) DESC, id DESC`).all(...st);
      const keep = Math.max(0, Number(keepLatest) || 0);
      const candidates = rows.slice(keep).filter((r) => String(r.finished_at || r.created_at) < cutoff);
      const del = this._p('DELETE FROM jobs WHERE id=?');
      let removed = 0;
      for (const r of candidates) removed += del.run(r.id).changes;
      return { removed, cutoff, keep_latest: keep };
    });
  }

  /**
   * 服务重启恢复：把遗留 running/queued 任务重新排队；running 项重置为 pending；已完成项跳过；
   * 若取消标记已置位则安全终结为 cancelled。不会重复写入或重复合并。
   */
  recover() {
    const recovered = [];
    const now = nowIso();
    this.store.withTransaction(() => {
      const jobs = this._p("SELECT * FROM jobs WHERE status IN ('queued','running') ORDER BY created_at ASC, id ASC").all();
      for (const row of jobs) {
        if (row.cancel_requested) {
          this._p("UPDATE jobs SET status='cancelled', finished_at=?, current_item=NULL, updated_at=? WHERE id=?").run(now, now, row.id);
          this._p("UPDATE job_items SET status=CASE WHEN status IN ('pending','running') THEN 'cancelled' ELSE status END, error=CASE WHEN status IN ('pending','running') THEN '任务已取消' ELSE error END, updated_at=? WHERE job_id=?").run(now, row.id);
          this._p("UPDATE jobs SET progress_json=? WHERE id=?").run(JSON.stringify({ ...(parseJson(row.progress_json, {}) || {}), running: false, stopped: true, active: [] }), row.id);
          continue;
        }
        const hasRunning = this._p("SELECT 1 AS x FROM job_items WHERE job_id=? AND status='running' LIMIT 1").get(row.id);
        if (hasRunning) {
          this._p("UPDATE job_items SET status=CASE WHEN result_json LIKE '%\"phase\":\"merged\"%' THEN 'merged' ELSE 'pending' END, error=NULL, updated_at=? WHERE job_id=? AND status='running'").run(now, row.id);
        }
        const c = this._recomputeCounts(row.id);
        const progress = parseJson(row.progress_json, {}) || {};
        progress.active = [];
        progress.running = false;
        progress.recovered_at = now;
        this._p(`
          UPDATE jobs SET status='queued', started_at=NULL, current_item=NULL, completed=?, success=?, failed=?,
            updated_at=? WHERE id=?
        `).run(c.completed, c.success, c.failed, now, row.id);
        this._p('UPDATE jobs SET progress_json=? WHERE id=?').run(JSON.stringify(progress), row.id);
        recovered.push(row.id);
      }
    });
    for (const id of recovered) this.enqueue(id);
    return recovered;
  }

  async _startJob(id) {
    if (this.active.has(id)) return;
    const job0 = this.getJob(id);
    if (!job0 || job0.status !== 'queued') return;
    const handler = this.handlers.get(job0.type);
    if (!handler) {
      this._finishWithError(id, Object.assign(new Error('未注册任务处理器：' + job0.type), { code: 'JOB_HANDLER_MISSING' }));
      return;
    }
    const controller = new AbortController();
    const signal = controller.signal;
    const startedAt = nowIso();
    this.store.withTransaction(() => {
      const cur = this._p('SELECT status FROM jobs WHERE id=?').get(id);
      if (!cur || cur.status !== 'queued') return;
      this._p("UPDATE jobs SET status='running', started_at=?, finished_at=NULL, current_item=NULL, updated_at=? WHERE id=?").run(startedAt, startedAt, id);
      const progress = parseJson((this._p('SELECT progress_json FROM jobs WHERE id=?').get(id) || {}).progress_json, {}) || {};
      progress.running = true;
      progress.stopped = false;
      progress.started_at = startedAt;
      progress.active = Array.isArray(progress.active) ? progress.active : [];
      progress.recent = Array.isArray(progress.recent) ? progress.recent : [];
      this._p('UPDATE jobs SET progress_json=? WHERE id=?').run(JSON.stringify(progress), id);
    });
    const activeStatuses = Array.isArray(handler.activeStatuses) && handler.activeStatuses.length ? handler.activeStatuses : ['pending'];
    const entry = { controller, promise: null };
    this.active.set(id, entry);
    entry.promise = (async () => {
      try {
        const job = this.getJob(id);
        if (handler.setup) await handler.setup(job, { signal, manager: this });
        const items = this.getJobItems(id, { statuses: activeStatuses });
        const workers = Math.max(1, Math.min(8, Number(job.workers) || 1));
        await mapWithConcurrency(items, workers, async (item) => {
          if (signal.aborted) return null;
          const fresh = this._itemRowToObj(this._p('SELECT * FROM job_items WHERE id=?').get(item.id));
          if (!fresh || !activeStatuses.includes(fresh.status)) return null;
          const itemLabel = fresh.label || String(item.seq + 1);
          if (fresh.status === 'pending') {
            this._markItemRunning(id, fresh, itemLabel);
          } else {
            this._addActiveLabel(id, itemLabel);
          }
          const ctx = this._makeCtx(id, fresh, itemLabel, signal);
          try {
            const ret = await handler.processItem(fresh, this.getJob(id), ctx);
            if (signal.aborted) { ctx.cancelItem('任务已取消'); return null; }
            const latest = this._p('SELECT status FROM job_items WHERE id=?').get(fresh.id);
            if (latest && latest.status === 'running') {
              const ok = ret && Object.prototype.hasOwnProperty.call(ret, 'ok') ? Boolean(ret.ok) : true;
              ctx.completeItem(ret === undefined ? null : ret, { success: ok });
            }
            return ret;
          } catch (e) {
            const latest = this._p('SELECT status FROM job_items WHERE id=?').get(fresh.id);
            if (signal.aborted) { ctx.cancelItem('任务已取消'); return null; }
            if (latest && latest.status !== 'done' && latest.status !== 'failed') {
              ctx.failItem(e);
            } else if (latest && latest.status === 'done') {
              // 业务已提交但后续步骤异常：保留完成标记，任务记错误由 finalize 处理
              ctx.noteError(e);
            }
            return null;
          }
        }, signal);

        // 任务被取消：未开始项标记 cancelled（保持 merged 中间态以便重试时只补校验）
        const current = this.getJob(id);
        if (signal.aborted || current?.cancel_requested) {
          this.store.withTransaction(() => {
            const now = nowIso();
            this._p("UPDATE job_items SET status='cancelled', error='任务已取消', updated_at=? WHERE job_id=? AND status IN ('pending','merged')").run(now, id);
            const c = this._recomputeCounts(id);
            this._p("UPDATE jobs SET status='cancelled', completed=?, success=?, failed=?, current_item=NULL, finished_at=?, updated_at=? WHERE id=?").run(c.completed, c.success, c.failed, now, now, id);
            const progress = parseJson((this._p('SELECT progress_json FROM jobs WHERE id=?').get(id) || {}).progress_json, {}) || {};
            progress.running = false;
            progress.stopped = true;
            progress.finished_at = now;
            progress.active = [];
            this._p('UPDATE jobs SET progress_json=? WHERE id=?').run(JSON.stringify(progress), id);
          });
        } else {
          // 正常结束：若仍有 pending/merged/running（异常跳过），标记为 failed/cancelled? 保守标 failed，暴露不一致
          this.store.withTransaction(() => {
            const now = nowIso();
            const leftover = this._p("SELECT id FROM job_items WHERE job_id=? AND status IN ('pending','running','merged')").all(id);
            for (const it of leftover) {
              this._p("UPDATE job_items SET status='failed', success=0, error='任务处理未完成', updated_at=? WHERE id=?").run(now, it.id);
            }
            const c = this._recomputeCounts(id);
            let resultObj = null;
            if (handler.finalize) {
              try { resultObj = handler.finalize(this.getJob(id), { manager: this }); } catch (_) {}
            }
            const failedCount = this._p("SELECT COUNT(*) AS c FROM job_items WHERE job_id=? AND (status='failed' OR (status='done' AND success=0))").get(id).c;
            // 校验类任务即使业务校验失败（item success=0）仍视为任务执行完成；仅项执行异常（status=failed）标记任务 failed
            const hasItemExceptions = this._p("SELECT COUNT(*) AS c FROM job_items WHERE job_id=? AND status='failed'").get(id).c > 0;
            const status = hasItemExceptions ? 'failed' : 'succeeded';
            const errObj = hasItemExceptions ? { code: 'JOB_ITEM_FAILED', message: `${hasItemExceptions} 个任务项执行异常` } : null;
            this._p(`
              UPDATE jobs SET status=?, completed=?, success=?, failed=?, current_item=NULL,
                finished_at=?, error_json=?, result_json=?, updated_at=? WHERE id=?
            `).run(
              status, c.completed, c.success, c.failed, now,
              errObj ? JSON.stringify(errObj) : null,
              resultObj !== null && resultObj !== undefined ? JSON.stringify(resultObj) : null,
              now, id
            );
            const progress = parseJson((this._p('SELECT progress_json FROM jobs WHERE id=?').get(id) || {}).progress_json, {}) || {};
            progress.running = false;
            progress.stopped = false;
            progress.finished_at = now;
            progress.active = [];
            this._p('UPDATE jobs SET progress_json=? WHERE id=?').run(JSON.stringify(progress), id);
          });
        }
      } catch (e) {
        if (signal.aborted || this.getJob(id)?.cancel_requested) {
          try { this._finalizeCancelled(id); } catch (_) {}
        } else {
          this._finishWithError(id, e);
        }
      } finally {
        this.active.delete(id);
        const finished = this.getJob(id);
        if (finished) this._resolveWaiters(id, finished);
        // 继续调度队列中的下一个任务
        setImmediate(() => { try { this._pump(); } catch (_) {} });
      }
    })();
  }

  _finishWithError(id, err) {
    try {
      this.store.withTransaction(() => {
        const now = nowIso();
        this._p("UPDATE job_items SET status='failed', success=0, error=COALESCE(error, ?), updated_at=? WHERE job_id=? AND status IN ('pending','running','merged')")
          .run(String(err.message || err).slice(0, 300), now, id);
        const c = this._recomputeCounts(id);
        const progress = parseJson((this._p('SELECT progress_json FROM jobs WHERE id=?').get(id) || {}).progress_json, {}) || {};
        progress.running = false;
        progress.stopped = true;
        progress.finished_at = now;
        progress.active = [];
        this._p(`
          UPDATE jobs SET status='failed', completed=?, success=?, failed=?, current_item=NULL,
            finished_at=?, error_json=?, updated_at=?, progress_json=? WHERE id=?
        `).run(c.completed, c.success, c.failed, now, JSON.stringify({ code: err.code || 'JOB_FAILED', message: String(err.message || err).slice(0, 500) }), now, JSON.stringify(progress), id);
      });
    } catch (_) {}
    const job = this.getJob(id);
    if (job) this._resolveWaiters(id, job);
  }

  _finalizeCancelled(id) {
    this.store.withTransaction(() => {
      const now = nowIso();
      this._p("UPDATE job_items SET status='cancelled', error='任务已取消', updated_at=? WHERE job_id=? AND status IN ('pending','running')").run(now, id);
      const c = this._recomputeCounts(id);
      this._p("UPDATE jobs SET status='cancelled', completed=?, success=?, failed=?, current_item=NULL, finished_at=?, updated_at=? WHERE id=?")
        .run(c.completed, c.success, c.failed, now, now, id);
      const progress = parseJson((this._p('SELECT progress_json FROM jobs WHERE id=?').get(id) || {}).progress_json, {}) || {};
      progress.running = false; progress.stopped = true; progress.finished_at = now; progress.active = [];
      this._p('UPDATE jobs SET progress_json=? WHERE id=?').run(JSON.stringify(progress), id);
    });
  }

  _markItemRunning(jobId, item, label) {
    this.store.withTransaction(() => {
      const now = nowIso();
      const cur = this._p('SELECT status FROM job_items WHERE id=?').get(item.id);
      if (!cur || cur.status !== 'pending') return;
      this._p("UPDATE job_items SET status='running', attempts=attempts+1, error=NULL, updated_at=? WHERE id=?").run(now, item.id);
      // 合并为单条 UPDATE，避免先写 current_item 再读改写 progress_json 的二次写入
      const row = this._p('SELECT progress_json FROM jobs WHERE id=?').get(jobId);
      const progress = parseJson(row && row.progress_json, {}) || {};
      const active = Array.isArray(progress.active) ? progress.active.slice() : [];
      active.push(label);
      progress.active = active;
      progress.running = true;
      this._p('UPDATE jobs SET progress_json=?, current_item=?, updated_at=? WHERE id=?').run(JSON.stringify(progress), label, now, jobId);
    });
  }

  _addActiveLabel(jobId, label) {
    this.store.withTransaction(() => this._addActiveLabelInTx(jobId, label, nowIso()));
  }

  _addActiveLabelInTx(jobId, label, now) {
    const row = this._p('SELECT progress_json FROM jobs WHERE id=?').get(jobId);
    const progress = parseJson(row && row.progress_json, {}) || {};
    const active = Array.isArray(progress.active) ? progress.active.slice() : [];
    active.push(label);
    progress.active = active;
    progress.running = true;
    this._p('UPDATE jobs SET progress_json=?, current_item=?, updated_at=? WHERE id=?').run(JSON.stringify(progress), label, now, jobId);
  }

  _removeActiveLabelInTx(jobId, label) {
    const row = this._p('SELECT progress_json FROM jobs WHERE id=?').get(jobId);
    const progress = parseJson(row && row.progress_json, {}) || {};
    const active = Array.isArray(progress.active) ? progress.active.slice() : [];
    const idx = active.indexOf(label);
    if (idx >= 0) active.splice(idx, 1);
    progress.active = active;
    return progress;
  }

  _makeCtx(jobId, item, label, signal) {
    const manager = this;
    const now = nowIso();
    return {
      signal,
      manager,
      jobId,
      itemId: item.id,
      label,
      /** 在同一事务内标记项完成并更新任务计数；返回 false 表示该项已终结（幂等保护）。 */
      completeItem(result, { success = true, brief = undefined } = {}) {
        return manager.store.withTransaction(() => {
          const cur = manager._p('SELECT * FROM job_items WHERE id=?').get(item.id);
          if (!cur || ['done', 'failed', 'cancelled'].includes(cur.status)) return false;
          const t = nowIso();
          manager._p("UPDATE job_items SET status='done', success=?, result_json=?, error=NULL, updated_at=? WHERE id=?")
            .run(success ? 1 : 0, JSON.stringify(result ?? null), t, item.id);
          manager._p('UPDATE jobs SET completed=completed+1, success=success+?, failed=failed+?, updated_at=? WHERE id=?')
            .run(success ? 1 : 0, success ? 0 : 1, t, jobId);
          const progress = manager._removeActiveLabelInTx(jobId, label);
          const briefObj = brief === undefined ? result : brief;
          const recentId = item.payload?.source_id ?? item.payload?.id ?? null;
          progress.last_item = { id: recentId, name: label, ok: Boolean(success), error_label: success ? null : (result && (result.error_label || result.error || null)) || null };
          if (briefObj && typeof briefObj === 'object') {
            progress.recent = Array.isArray(progress.recent) ? progress.recent.slice() : [];
            progress.recent.push(compactRecent(briefObj, recentId, label, success, result));
            if (progress.recent.length > RECENT_MAX) progress.recent.splice(0, progress.recent.length - RECENT_MAX);
          }
          progress.completed = (progress.completed || 0) + 1;
          progress.successful = (progress.successful || 0) + (success ? 1 : 0);
          progress.failed = (progress.failed || 0) + (success ? 0 : 1);
          manager._p('UPDATE jobs SET progress_json=?, current_item=NULL, updated_at=? WHERE id=?').run(JSON.stringify(progress), t, jobId);
          return true;
        });
      },
      failItem(error, { result = null } = {}) {
        return manager.store.withTransaction(() => {
          const cur = manager._p('SELECT * FROM job_items WHERE id=?').get(item.id);
          if (!cur || ['done', 'failed', 'cancelled'].includes(cur.status)) return false;
          const t = nowIso();
          const msg = String(error && error.message ? error.message : error || '任务项失败').slice(0, 300);
          manager._p("UPDATE job_items SET status='failed', success=0, result_json=COALESCE(?, result_json), error=?, updated_at=? WHERE id=?")
            .run(result === null ? null : JSON.stringify(result), msg, t, item.id);
          manager._p('UPDATE jobs SET completed=completed+1, failed=failed+1, updated_at=? WHERE id=?').run(t, jobId);
          const progress = manager._removeActiveLabelInTx(jobId, label);
          progress.last_item = { id: item.payload?.source_id ?? item.payload?.id ?? null, name: label, ok: false, error: msg };
          progress.completed = (progress.completed || 0) + 1;
          progress.failed = (progress.failed || 0) + 1;
          progress.recent = Array.isArray(progress.recent) ? progress.recent : [];
          progress.recent.push({ id: item.payload?.source_id ?? item.payload?.id ?? null, name: label, ok: false, error_label: msg, error: msg });
          if (progress.recent.length > RECENT_MAX) progress.recent.splice(0, progress.recent.length - RECENT_MAX);
          manager._p('UPDATE jobs SET progress_json=?, current_item=NULL, updated_at=? WHERE id=?').run(JSON.stringify(progress), t, jobId);
          return true;
        });
      },
      cancelItem(reason = '任务已取消') {
        return manager.store.withTransaction(() => {
          const cur = manager._p('SELECT status FROM job_items WHERE id=?').get(item.id);
          if (!cur || ['done', 'failed', 'cancelled'].includes(cur.status)) return false;
          const t = nowIso();
          manager._p("UPDATE job_items SET status='cancelled', error=?, updated_at=? WHERE id=?").run(String(reason).slice(0, 200), t, item.id);
          const progress = manager._removeActiveLabelInTx(jobId, label);
          manager._p('UPDATE jobs SET progress_json=?, current_item=NULL, updated_at=? WHERE id=?').run(JSON.stringify(progress), t, jobId);
          return true;
        });
      },
      /** 写入项中间态（如 apply_merge 的 merged；不改变任务完成计数）。 */
      setItemStatus(status, { result = undefined, error = null, success = undefined } = {}) {
        return manager.store.withTransaction(() => {
          const cur = manager._p('SELECT * FROM job_items WHERE id=?').get(item.id);
          if (!cur || ['done', 'failed', 'cancelled'].includes(cur.status)) return false;
          const t = nowIso();
          const resultJson = result === undefined ? cur.result_json : JSON.stringify(result);
          const succ = success === undefined ? cur.success : (success ? 1 : 0);
          manager._p('UPDATE job_items SET status=?, success=?, result_json=?, error=?, updated_at=? WHERE id=?')
            .run(String(status), succ, resultJson, error === null ? null : String(error).slice(0, 300), t, item.id);
          return true;
        });
      },
      noteError(error) {
        try {
          const t = nowIso();
          manager._p('UPDATE jobs SET error_json=?, updated_at=? WHERE id=?').run(JSON.stringify({ code: error?.code || 'JOB_ITEM_WARNING', message: String(error?.message || error).slice(0, 500) }), t, jobId);
        } catch (_) {}
      },
      updateProgress(patch = {}) {
        return manager.store.withTransaction(() => {
          const row = manager._p('SELECT progress_json FROM jobs WHERE id=?').get(jobId);
          const progress = { ...(parseJson(row && row.progress_json, {}) || {}), ...patch };
          manager._p('UPDATE jobs SET progress_json=?, updated_at=? WHERE id=?').run(JSON.stringify(progress), nowIso(), jobId);
          return progress;
        });
      },
    };
  }
}

module.exports = { JobManager, TERMINAL };
