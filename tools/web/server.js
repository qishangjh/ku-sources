#!/usr/bin/env node
'use strict';
/**
 * 单条书源傻瓜工具 Web 服务（零额外依赖，仅绑定 127.0.0.1）。
 *
 * 后端升级要点：
 * - 统一 API 契约：成功 { success:true, data, meta:{request_id, api_version,...} }；
 *   失败 { success:false, error:{ code, message, details }, meta }；保留旧字段（code:0 + 顶层业务字段）
 *   与 /api/v1 前缀别名，旧前端无需改动即可继续工作。
 * - 统一异常处理、请求体 2MB 上限（413）、参数校验、X-Request-Id 与结构化请求日志。
 * - 批量校验 / 合并工作流走持久化 JobManager（可取消、重试、并发控制、重启恢复、幂等写入）；
 *   旧同步接口继续等待任务完成后返回原响应结构。
 * - 备份/恢复 API 使用 SQLite 原生 VACUUM INTO；恢复必须二次确认且失败保留原库。
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { extractFromInput } = require('../mvp/src/extract');
const { buildCandidates, validateCandidate } = require('../mvp/src/candidates');
const { lookupCandidateSources } = require('../db/candidateLookup');
const { checkSource, validateS0, failedStages, STAGE_LABELS, needsManualBrowserVerification } = require('../mvp/src/check');
const { buildPrompt, selectKnowledgeSections, assertNoPlaintextSecrets, redactDeep } = require('../mvp/src/prompt');
const { makeLogMd } = require('../mvp/src/log');
const { LibraryStore, SEED_DB, isSuccess } = require('../db/store');
const { JobManager, TERMINAL: JOB_TERMINAL } = require('../db/jobs');
const { filterItems, computeFacets, isDue, normalizeFilters } = require('./filter');
const { detectDuplicates, findSimilar } = require('../db/dedupe');
const { buildMergePrompt } = require('../db/merge-prompt');
const { convertSource, detectFormat } = require('../mvp/src/converter');
const fanhuaAdapter = require('../sidecar/fanhua-adapter');
const { planClientMerge } = require('../db/client-merge');
const { repairSource } = require('./repair');

const WEB_DIR = __dirname;
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(WEB_DIR, 'public');
const EVIDENCE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'client_evidence.py');
const EVIDENCE_STORE = process.env.EVIDENCE_STORE || path.join(REPO_ROOT, 'data', 'client-verifications.json');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const API_VERSION = '1';

/** 统一业务异常：携带 HTTP 状态、稳定错误码与可选 details。 */
class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
function badRequest(message, code = 'BAD_REQUEST', details = null) { return new ApiError(400, code, message, details); }
function notFound(message = 'Not found', code = 'NOT_FOUND') { return new ApiError(404, code, message); }
function conflict(message, code = 'CONFLICT', details = null) { return new ApiError(409, code, message, details); }

const CODE_STATUS = {
  NOT_FOUND: 404, JOB_NOT_FOUND: 404, BACKUP_NOT_FOUND: 404, RESTORE_NOT_FOUND: 404,
  BAD_REQUEST: 400, INVALID_BODY: 400, INVALID_JSON: 400, VALIDATION_ERROR: 400,
  BACKUP_PATH_INVALID: 400, BACKUP_CORRUPTED: 400, BACKUP_INVALID: 400, BACKUP_IN_TRANSACTION: 400,
  RESTORE_CONFIRM_REQUIRED: 400, SEED_DB_READONLY: 400, RESTORE_UNSUPPORTED: 400,
  JOB_RETRYABLE: 409, JOB_ACTIVE: 409, JOB_CONFLICT: 409, BUSY: 409, MERGE_CONFLICT: 409,
  REQUEST_TOO_LARGE: 413, METHOD_NOT_ALLOWED: 405,
};
function normalizeError(e) {
  if (e instanceof ApiError) return { status: e.status, code: e.code, message: e.message, details: e.details ?? null };
  const rawCode = e && typeof e.code === 'string' ? e.code : '';
  let status = Number(e && e.status) || CODE_STATUS[rawCode] || 0;
  if (!status && e instanceof SyntaxError) status = 400;
  if (!status) status = 500;
  let code = rawCode || (status === 404 ? 'NOT_FOUND' : status === 400 ? 'BAD_REQUEST' : 'INTERNAL_ERROR');
  if (status === 409 && ['ER_'].some((p) => String(e.code || '').startsWith(p))) code = 'CONFLICT';
  const message = status >= 500 && !e?.status ? '内部处理异常，未禁用任何书源' : String(e && e.message ? e.message : e || '未知错误').slice(0, 500);
  const details = e && e.details !== undefined ? e.details : (e && e.path ? { path: e.path } : null);
  return { status, code, message, details };
}

function requestIdOf(req) {
  const raw = String(req.headers['x-request-id'] || '').trim();
  if (/^[A-Za-z0-9._-]{1,64}$/.test(raw)) return raw;
  return crypto.randomUUID();
}

function makeMeta(ctx, extra = null) {
  const meta = {
    request_id: ctx.requestId,
    api_version: API_VERSION,
    timestamp: new Date().toISOString(),
    duration_ms: Date.now() - ctx.startedAt,
  };
  return extra && typeof extra === 'object' ? { ...meta, ...extra } : meta;
}

/** 成功响应：统一契约 + 旧版兼容字段（code:0 + 顶层业务字段），并对输出做明文密钥断言。 */
function sendOk(res, ctx, payload, { status = 200, legacy = null, meta = null, allowRuleTokens = false, headers = {} } = {}) {
  const data = payload === undefined ? null : payload;
  const isV1 = Boolean(ctx && ctx.isV1 === true);
  // /api/v1 只返回统一信封（success/code/data/meta），不再复制 data 顶层旧版字段（响应体积约减半）
  const legacyObj = isV1 ? {} : (legacy || (data && typeof data === 'object' && !Array.isArray(data) ? data : {}));
  const legacyFields = {};
  for (const [k, v] of Object.entries(legacyObj || {})) {
    if (k === 'success' || k === 'error' || k === 'meta' || k === 'code') continue;
    if (legacy === null && k === 'data') continue;
    legacyFields[k] = v;
  }
  let body = { success: true, ...legacyFields, code: 0, data, meta: makeMeta(ctx, meta) };
  const text = JSON.stringify(body);
  try {
    assertNoPlaintextSecrets(text, { allowRuleTokens });
  } catch (e) {
    return sendFail(res, ctx, 500, 'SECRET_REDACTION_BLOCKED', e.message);
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

/** 失败响应：统一错误对象 + 旧版 message/code 字段。 */
function sendFail(res, ctx, status, code, message, details = null, headers = {}) {
  const body = {
    success: false,
    code: status,
    message,
    error: { code, message, details: details ?? null },
    meta: makeMeta(ctx),
  };
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { req.resume(); } catch (_) {}
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(new ApiError(413, 'REQUEST_TOO_LARGE', `请求体超过 ${Math.round(MAX_BODY_BYTES / 1024 / 1024)}MB 上限`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!chunks.length) return resolve({});
      let doc;
      try { doc = JSON.parse(Buffer.concat(chunks).toString('utf-8')); }
      catch (_) { return reject(badRequest('请求体不是合法 JSON', 'INVALID_JSON')); }
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        return reject(badRequest('请求体必须是 JSON 对象', 'INVALID_BODY'));
      }
      resolve(doc);
    });
    req.on('error', (e) => fail(badRequest('读取请求体失败: ' + (e.message || e), 'BAD_REQUEST')));
    req.on('aborted', () => fail(badRequest('请求被中断', 'BAD_REQUEST')));
  });
}

function runEvidenceCli(args) {
  return new Promise((resolve) => {
    const python = process.env.PYTHON || 'python';
    const proc = spawn(python, ['-X', 'utf8', EVIDENCE_SCRIPT, ...args], { cwd: REPO_ROOT });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => resolve({ code: 2, stdout: '', stderr: err.message }));
    proc.on('close', (code) => resolve({ code: code ?? 2, stdout, stderr }));
  });
}

const STATIC_FILES = new Set([
  'index.html', 'tokens.css', 'style.css',
  'js/utils.js', 'js/state.js', 'js/bridge.js', 'js/library.js', 'js/groups.js',
  'js/dedupe.js', 'js/detail.js', 'js/similar.js', 'js/formSchema.js', 'js/editor.js',
  'js/visual.js', 'js/debug.js', 'js/ops.js', 'js/main.js', 'js/candidates.js', 'js/theme.js',
]);

function serveStatic(ctx, res, name) {
  if (!STATIC_FILES.has(name)) return sendFail(res, ctx, 404, 'NOT_FOUND', 'Not found');
  const file = path.join(PUBLIC_DIR, name);
  const mime = name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
  fs.readFile(file, (err, buf) => {
    if (err) return sendFail(res, ctx, 404, 'NOT_FOUND', 'Not found');
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'X-Request-Id': ctx.requestId });
    res.end(buf);
  });
}

const SOURCE_TYPE_LABELS = { 0: '小说', 1: '音频', 2: '漫画', 3: '文件', 4: '视频' };
const ERROR_KIND_LABELS = {
  CONTRACT_INVALID: '结构失效', CSS_TOKEN_MISS: '规则未命中', JS_RUNTIME_REQUIRED: '需客户端实测',
  JS_SANDBOX_NETWORK_BLOCKED: '脚本联网被拦截', READ_TIMEOUT: '读取超时', UNREACHABLE: '无法连接',
  PARTIAL_CHAIN: '部分链路失败', CONTENT_EMPTY: '正文为空', TOC_EMPTY: '目录为空',
  EMPTY_SEARCH_RESULT: '搜索词无匹配结果',
};
const VERDICT_LABELS = {
  valid: '通过', invalid: '结构无效', rule_mismatch: '规则失配', timeout: '超时',
  auth_required: '需登录/鉴权', unreachable: '无法连接', needs_client_test: '需实测', unknown: '未确认',
};

/** 失败类型/原因文案：已知枚举用中文映射；客户端校验给出的中文原因（如「网站失效」「校验超时」）直接展示。 */
function errorKindLabel(errorType, verdict) {
  if (!errorType) return VERDICT_LABELS[verdict] || verdict || '未知原因';
  if (ERROR_KIND_LABELS[errorType]) return ERROR_KIND_LABELS[errorType];
  if (VERDICT_LABELS[errorType]) return VERDICT_LABELS[errorType];
  if (/^[A-Z0-9_]+$/.test(errorType)) return VERDICT_LABELS[verdict] || errorType;
  return errorType;
}

/** 读取 report_json 并派生诚实口径：成功基线受保护、复测诊断与成功来源（只读，不改库，遵守 ADR-06）。 */
function parseReport(row) {
  const raw = row && (row.report_json ?? row.result);
  if (!raw) return null;
  try {
    const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return r && typeof r === 'object' ? r : null;
  } catch (_) { return null; }
}
function successContext(row) {
  const report = parseReport(row);
  const isSuccessBaseline = row && row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid';
  const diagnostic = isSuccessBaseline && report && (report.verdict !== 'valid' || report.disposition !== 'ENABLE')
    ? {
        verdict: report.verdict || null,
        disposition: report.disposition || null,
        error_kind: report.error_kind || null,
        checked_at: report.checked_at || null,
        baseline_protected: Boolean(report.baseline_protected),
        failed_stages: failedStageNames(report),
        error_label: errorKindLabel(report.error_kind || report.verdict, report.verdict),
        note: report.baseline_note || null,
      }
    : null;
  const originTag = report && typeof report.source === 'string' ? report.source : '';
  const success_origin = originTag.startsWith('client:') ? 'client'
    : (report && report.all_four_pass ? 'local' : 'legacy');
  const success_basis = diagnostic ? 'baseline_protected'
    : (success_origin === 'client' ? 'client_evidence'
      : (success_origin === 'local' ? 'local_four_pass' : 'imported_baseline'));
  const success_label = {
    baseline_protected: '基线成功 · 复测未通过',
    client_evidence: '客户端标签成功',
    local_four_pass: '本地四链通过',
    imported_baseline: '历史基线成功',
  }[success_basis];
  return { report, diagnostic, success_origin, success_basis, success_label };
}

function briefItem(row) {
  if (!row) return null;
  const successful = row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid';
  const ctx = successContext(row);
  const errorKind = row.result?.error_kind || (row.verdict === 'stale' ? 'RULES_CHANGED' : null);
  const errorType = successful ? (ctx.diagnostic ? (ctx.diagnostic.error_kind || ctx.diagnostic.verdict || 'UNKNOWN') : null)
    : (row.verdict === 'stale' ? 'RULES_CHANGED'
      : (!row.last_checked_at ? 'UNVALIDATED' : (errorKind || row.verdict || 'UNKNOWN')));
  const resultForStages = successful ? (ctx.diagnostic ? ctx.report : {}) : (row.result || {});
  const failStages = errorType === 'PARTIAL_CHAIN' ? failedStageNames(resultForStages) : (ctx.diagnostic ? ctx.diagnostic.failed_stages : []);
  const baseLabel = successful ? (ctx.diagnostic ? '复测：' + (ctx.diagnostic.error_label || '未通过') : '—')
    : (errorType === 'UNVALIDATED' ? '未校验'
      : errorType === 'RULES_CHANGED' ? '规则已变更，需重测'
        : errorKindLabel(errorType, row.verdict));
  const errorLabel = errorType === 'PARTIAL_CHAIN' && failStages.length
    ? baseLabel + '（' + failStages.join('、') + '）'
    : baseLabel;
  return {
    id: row.id, name: row.name, url: row.url, type: row.type, group_name: row.group_name,
    type_label: SOURCE_TYPE_LABELS[row.type] || ('类型' + row.type),
    identity_key: row.identity_key, origin: row.origin, notes: row.notes, template: row.template,
    created_at: row.created_at, updated_at: row.updated_at,
    last_checked_at: row.last_checked_at, last_validated_at: row.last_validated_at,
    verdict: row.verdict, disposition: row.disposition, all_four_pass: row.all_four_pass,
    successful, error_type: errorType, error_label: errorLabel, failed_stages: failStages,
    success_origin: ctx.success_origin, success_basis: ctx.success_basis, success_label: ctx.success_label,
    baseline_protected: Boolean(ctx.diagnostic && ctx.diagnostic.baseline_protected),
    diagnostic: ctx.diagnostic,
  };
}

/** 从校验结果里取「具体失败的链路」中文名（新报告直接读 failed_stages，旧报告回退解析 stage_matrix）。 */
function failedStageNames(result) {
  const r = result || {};
  const keys = Array.isArray(r.failed_stages) ? r.failed_stages : failedStages(r.stage_matrix || {});
  return keys.map((k) => STAGE_LABELS[k] || k);
}

/** 校验不通过时计入分组的原因标签（优先酷阅诊断分组，其次失败类型中文名，部分链路失败附带具体链路）。 */
function failGroupLabel(result) {
  if (!result) return '';
  const groups = Array.isArray(result.kuyue_groups) ? result.kuyue_groups.filter(Boolean) : [];
  if (groups.length) return String(groups[0]);
  const kind = result.error_kind;
  let label = errorKindLabel(kind || result.verdict, result.verdict);
  if (kind === 'PARTIAL_CHAIN') {
    const names = failedStageNames(result);
    if (names.length) label += '（' + names.join('、') + '）';
  }
  return label;
}

/** 书源关键规则摘要（脱敏、截断），用于相似书源并排对比。 */
function ruleSummary(source) {
  const s = source || {};
  const cut = (v, n) => redactDeep(String(v || '')).slice(0, n);
  return {
    searchUrl: cut(s.searchUrl, 200),
    bookList: cut((s.ruleSearch || {}).bookList, 160),
    chapterList: cut((s.ruleToc || {}).chapterList, 160),
    content: cut((s.ruleContent || {}).content, 160),
  };
}

/** 校验单条书源（S0 + 实测），返回原始 result 与日志/prompt 材料；不写库。 */
async function evaluateLibraryRow(row, { timeoutMs = 10000, signal = null, scriptProbe = false, sessionCookies = null, sessionUserAgent = '' } = {}) {
  const s0 = validateS0(row.source);
  const result = s0.length
    ? {
        verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
        stage_matrix: {}, all_four_pass: false, kuyue_groups: [], steps: [],
        log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }],
        evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0,
      }
    : await checkSource(row.source, { timeoutMs, signal, scriptProbe, sessionCookies, sessionUserAgent });
  const notes = row.notes ? [row.notes] : [];
  const logMd = makeLogMd(row.source, result, notes);
  const promptMd = buildPrompt({ source: row.source, result, extractNotes: notes, includeKnowledge: true });
  return { result, logMd, promptMd, failGroup: failGroupLabel(result) };
}

function buildProgressFromJob(job) {
  const fallback = { running: false, total: 0, completed: 0, successful: 0, failed: 0, stopped: false, active: [], last_item: null, recent: [] };
  if (!job) return fallback;
  const p = job.progress && typeof job.progress === 'object' ? job.progress : {};
  const running = job.status === 'queued' || job.status === 'running';
  return {
    running,
    job_id: job.id,
    scope: job.payload?.scope || null,
    total: Number(job.total) || 0,
    completed: Number(job.completed) || 0,
    successful: Number(job.success) || 0,
    failed: Number(job.failed) || 0,
    stopped: job.status === 'cancelled' || (Boolean(p.stopped) && !running),
    started_at: job.started_at || p.started_at || job.created_at || null,
    finished_at: job.finished_at || p.finished_at || null,
    workers: Number(job.workers) || 1,
    active: Array.isArray(p.active) ? p.active : [],
    last_item: p.last_item || null,
    recent: Array.isArray(p.recent) ? p.recent : [],
  };
}

/** 规范化 apply-merge 请求中的 groups（含契约预校验，任一非法则不创建任务/不改源库）。 */
function normalizeMergeGroups(rawGroups) {
  const groups = [];
  for (let i = 0; i < rawGroups.length; i++) {
    const g = rawGroups[i] || {};
    let source = g.source;
    if (typeof source === 'string') { try { source = JSON.parse(source); } catch (_) { source = null; } }
    if (Array.isArray(source)) source = source[0];
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      throw badRequest(`第 ${i + 1} 组的合并书源不是合法的 JSON 对象`, 'VALIDATION_ERROR');
    }
    const s0 = validateS0(source);
    if (s0.length) {
      throw new ApiError(400, 'VALIDATION_ERROR', `第 ${i + 1} 组合并书源契约校验未通过：${s0.join('；')}，源库未改动`, { s0, group_index: i });
    }
    const ids = (Array.isArray(g.ids) ? g.ids : []).map(Number).filter(Number.isInteger);
    groups.push({ ids, source });
  }
  return groups;
}

function jobConflictIfActive(jobs, app) {
  if (jobs.hasActiveJob(['validate', 'apply_merge'])) {
    throw conflict('已有校验/合并任务进行中，请稍候', 'BUSY');
  }
  if (app && app.singleValidating) throw conflict('已有单条校验任务进行中，请稍候', 'BUSY');
}

function registerJobHandlers(jobs, store) {
  // ---- 批量校验处理器：网络校验在事务外，写库 + 标记完成在同一事务内 ----
  jobs.registerHandler('validate', {
    activeStatuses: ['pending'],
    async processItem(item, job, ctx) {
      const sourceId = Number(item.payload && item.payload.source_id);
      const baseRow = store.get(sourceId);
      if (!baseRow) throw Object.assign(new Error('书源不存在 #' + sourceId), { code: 'NOT_FOUND' });
      const payload = job.payload || {};
      const timeoutMs = Math.min(30000, Math.max(1000, Number(payload.timeoutMs) || 10000));
      const signal = ctx.signal;
      const data = await evaluateLibraryRow(baseRow, { timeoutMs, signal, scriptProbe: payload.scriptProbe === true });
      if (signal.aborted) return null;
      return store.withTransaction(() => {
        if (signal.aborted) { ctx.cancelItem('任务已取消'); return null; }
        const fresh = store.get(sourceId);
        if (!fresh) throw Object.assign(new Error('书源已被删除 #' + sourceId), { code: 'NOT_FOUND' });
        const saved = store.recordValidation(sourceId, data.result, {
          logMd: data.logMd, promptMd: data.promptMd, failGroup: data.failGroup,
          preserveSuccess: payload.preserveSuccess !== false,
        });
        if (!saved) throw Object.assign(new Error('校验结果写入失败 #' + sourceId), { code: 'DB_WRITE_FAILED' });
        const brief = briefItem(saved);
        ctx.completeItem(brief, { success: brief.successful, brief });
        return brief;
      });
    },
    finalize(job, { manager }) {
      const c = manager._recomputeCounts(job.id);
      return {
        scope: job.payload?.scope || 'all', total: c.total, completed: c.completed,
        successful: c.success, failed: c.failed, merged: c.merged,
      };
    },
  });

  // ---- 合并工作流处理器：合并 + 标记 merged 中间态原子提交；重启后只补校验不重复合并 ----
  jobs.registerHandler('apply_merge', {
    activeStatuses: ['pending', 'merged'],
    async setup() {
      if (store.opts.autoBackup === false || store.dbPath === ':memory:') return;
      try {
        store.createBackup({ reason: 'pre-apply-merge', triggerOp: 'apply_merge' });
      } catch (e) {
        throw Object.assign(new Error('合并前自动备份失败，任务已取消：' + e.message), { code: 'BACKUP_FAILED' });
      }
    },
    async processItem(item, job, ctx) {
      const payload = job.payload || {};
      const p = item.payload || {};
      const signal = ctx.signal;
      const timeoutMs = Math.min(30000, Math.max(1000, Number(payload.timeoutMs) || 15000));
      const shouldValidate = payload.validate !== false;
      let rep;
      let entryBase;

      if (item.status === 'merged' && item.result && item.result.phase === 'merged' && item.result.merge) {
        rep = item.result.merge;
        entryBase = item.result.entry;
      } else {
        if (signal.aborted) return null;
        const merged = store.withTransaction(() => {
          if (signal.aborted) { ctx.cancelItem('任务已取消'); return null; }
          const r = store.replaceGroupWithMerged({
            ids: p.ids || [], source: p.source, origin: 'merge', skipBackup: true,
          });
          const row = store.get(r.item.id);
          const brief = briefItem(row);
          const base = {
            group_index: p.group_index,
            replaced_ids: r.replaced_ids,
            deleted_ids: r.deleted_ids,
            deleted_count: r.deleted_count,
            kept_id: r.kept_id,
            baseline_protected: r.baseline_protected,
            baseline_id: r.baseline_id,
            validated: false,
            item: brief,
            library: brief,
            log_md: row.log_md || '',
            prompt_md: row.prompt_md || '',
          };
          if (shouldValidate) {
            ctx.setItemStatus('merged', { result: { phase: 'merged', merge: r, entry: base } });
            return { pendingValidation: true, rep: r, entryBase: base };
          }
          ctx.completeItem(base, { success: true });
          return { pendingValidation: false, finalEntry: base };
        });
        if (!merged) return null;
        if (!merged.pendingValidation) return merged.finalEntry;
        rep = merged.rep;
        entryBase = merged.entryBase;
      }

      if (!shouldValidate) {
        return store.withTransaction(() => {
          ctx.completeItem({ ...entryBase, validated: false }, { success: true });
          return { ...entryBase, validated: false };
        });
      }
      if (signal.aborted) return null;
      const rowNow = store.get(rep.item.id);
      if (!rowNow) throw Object.assign(new Error('合并后的书源不存在 #' + rep.item.id), { code: 'NOT_FOUND' });
      const data = await evaluateLibraryRow(rowNow, { timeoutMs, signal, scriptProbe: payload.scriptProbe === true });
      if (signal.aborted) return null;
      return store.withTransaction(() => {
        if (signal.aborted) { ctx.cancelItem('任务已取消'); return null; }
        const fresh = store.get(rep.item.id);
        if (!fresh) throw Object.assign(new Error('合并后的书源已被删除 #' + rep.item.id), { code: 'NOT_FOUND' });
        const saved = store.recordValidation(rep.item.id, data.result, {
          logMd: data.logMd, promptMd: data.promptMd, failGroup: data.failGroup,
          preserveSuccess: rep.baseline_protected,
        });
        if (!saved) throw Object.assign(new Error('校验结果写入失败 #' + rep.item.id), { code: 'DB_WRITE_FAILED' });
        const lib = briefItem(saved);
        const full = {
          ...entryBase, validated: true, item: lib, library: lib,
          log_md: saved.log_md || '', prompt_md: saved.prompt_md || '',
        };
        ctx.completeItem(full, { success: true });
        return full;
      });
    },
    finalize(job, { manager }) {
      const c = manager._recomputeCounts(job.id);
      return { total: c.total, completed: c.completed, applied: c.completed, merged: c.merged };
    },
  });

  return jobs;
}

/**
 * 一次性人工验证会话（纯内存态，按 origin 隔离）。
 * 仅接收用户在浏览器完成人机验证后主动提供的 Cookie，不写库、不写日志、不回显、不进导出/prompt。
 */
const MANUAL_SESSION_TTL_MS = 15 * 60 * 1000;
const COOKIE_PAIR_RE = /^[A-Za-z0-9_.-]{1,64}=[A-Za-z0-9._~+/=-]{0,512}$/;
function createManualSessionStore(ttlMs = MANUAL_SESSION_TTL_MS) {
  const sessions = new Map();
  const prune = (now = Date.now()) => {
    for (const [k, v] of sessions) if (v.expiresAt <= now) sessions.delete(k);
  };
  return {
    set({ origin, cookie, userAgent }) {
      const trimmed = String(origin || '').trim();
      let parsed;
      try { parsed = new URL(trimmed); } catch (_) { throw badRequest('origin 必须是 http/https 源（如 https://example.com）', 'INVALID_ORIGIN'); }
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin !== trimmed) {
        throw badRequest('origin 必须是完整的 http/https 源（不含路径与查询）', 'INVALID_ORIGIN');
      }
      const rawCookie = String(cookie || '').trim();
      if (!rawCookie || rawCookie.length > 4096 || /[\r\n\0]/.test(rawCookie)) {
        throw badRequest('会话 Cookie 为空、过长或含非法字符', 'INVALID_COOKIE');
      }
      const pairs = rawCookie.split(';').map((p) => p.trim()).filter(Boolean);
      if (!pairs.length || pairs.length > 64 || !pairs.every((p) => COOKIE_PAIR_RE.test(p))) {
        throw badRequest('会话 Cookie 格式不合法（应为 name=value; ...）', 'INVALID_COOKIE');
      }
      const ua = String(userAgent || '').trim();
      if (ua.length > 256 || /[\r\n\0]/.test(ua)) throw badRequest('浏览器 User-Agent 含非法字符', 'INVALID_USER_AGENT');
      if (sessions.size >= 20) prune();
      if (sessions.size >= 20) throw conflict('人工验证会话数量已达上限，请先清除', 'SESSION_LIMIT');
      const expiresAt = Date.now() + Math.max(1, Number(ttlMs) || MANUAL_SESSION_TTL_MS);
      sessions.set(trimmed, { cookie: pairs.join('; '), userAgent: ua, expiresAt });
      return { origin: trimmed, expires_at: new Date(expiresAt).toISOString(), has_user_agent: Boolean(ua) };
    },
    get(origin) {
      prune();
      const v = sessions.get(String(origin || ''));
      return v && v.expiresAt > Date.now() ? v : null;
    },
    cookiesMap() {
      prune();
      return new Map([...sessions].map(([k, v]) => [k, v.cookie]));
    },
    userAgentFor(origin) {
      const v = this.get(origin);
      return v ? v.userAgent : '';
    },
    list() {
      prune();
      return [...sessions].map(([origin, v]) => ({ origin, expires_at: new Date(v.expiresAt).toISOString(), has_user_agent: Boolean(v.userAgent) }));
    },
    clear(origin) {
      prune();
      if (origin) return sessions.delete(String(origin)) ? 1 : 0;
      const n = sessions.size;
      sessions.clear();
      return n;
    },
  };
}

// 数据版本号记忆化：读路径（列表/统计/分组/分面）按 store 数据版本号缓存，写事务提交后版本递增自动失效
const libCaches = new WeakMap();
const LIB_CACHE_MAX = 200;
// 写后增量补丁上限：一次写事务触碰的 id 不超过该值时只替换受影响行，避免重跑全表查询与 brief 构造
const PATCH_MAX_IDS = 30;

/**
 * 写后首读增量补丁：store 记录了每个写事务触碰的书源 id（changesSince）。
 * 小批量单行更新（批量校验逐条写库、改分组、编辑书源等）只重算受影响行的 brief 并就地替换到
 * 已缓存的 scoped 列表里；重排/删除批量/恢复等无法安全补丁的变化仍走整表失效。
 * 仅对「手动顺序」与「按 id」两种稳定排序补丁（其余排序的位置依赖多字段，直接失效更稳妥）。
 */
function patchLibraryCache(store, entry, ver) {
  const delta = typeof store.changesSince === 'function' ? store.changesSince(entry.version) : null;
  if (!delta || delta.full || !delta.ids.length || delta.ids.length > PATCH_MAX_IDS) return false;
  const scoped = [];
  for (const [key, value] of entry.map) {
    if (!key.startsWith('lib|scoped|')) continue;
    const parts = key.split('|'); // lib | scoped | days | scope | sort
    if (parts[4] !== 'manual' && parts[4] !== 'id') continue;
    scoped.push({ key, value, days: Number(parts[2]), scope: parts[3], sort: parts[4] });
  }
  if (!scoped.length) return false;
  const updates = new Map();
  try {
    for (const id of delta.ids) {
      const row = store.get(id);
      updates.set(id, row ? briefItem(row) : null); // null 表示该行已删除
    }
  } catch (_) { return false; }
  for (const { key, value, days, scope, sort } of scoped) {
    const arr = Array.isArray(value) ? value : [];
    const existing = new Set(arr.map((x) => x.id));
    let next = [];
    for (const item of arr) {
      if (!updates.has(item.id)) { next.push(item); continue; }
      const fresh = updates.get(item.id);
      if (fresh) next.push(fresh);
    }
    for (const [id, fresh] of updates) {
      if (fresh && !existing.has(id)) next.push(fresh);
    }
    if (scope !== 'all') next = applyLegacyScope(next, scope, days);
    if (sort === 'id') next.sort((a, b) => a.id - b.id);
    entry.map.set(key, next);
  }
  // 派生缓存（matched/meta/stats/groups/options）依赖过滤与统计结果，按需重算
  for (const key of [...entry.map.keys()]) {
    if (!key.startsWith('lib|scoped|')) entry.map.delete(key);
  }
  return true;
}

function memoLibrary(store, key, compute) {
  const ver = typeof store.dataVersion === 'function' ? store.dataVersion() : null;
  if (ver === null) return compute();
  let entry = libCaches.get(store);
  if (!entry) { entry = { version: ver, map: new Map() }; libCaches.set(store, entry); }
  if (entry.version !== ver) {
    // 优先增量补丁；无法安全补丁时整表清空，避免旧版本条目滞留（内存随写次数线性增长）
    let patched = false;
    try { patched = patchLibraryCache(store, entry, ver); } catch (_) { patched = false; }
    if (!patched) entry.map.clear();
    entry.version = ver;
  }
  const cache = entry.map;
  if (cache.has(key)) return cache.get(key);
  const value = compute();
  if (cache.size >= LIB_CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
}

/** 仅测试/诊断用：当前 store 对应的记忆化缓存条目数。 */
function memoCacheSize(store) {
  const entry = libCaches.get(store);
  return entry ? entry.map.size : 0;
}

function createApp(store, opts = {}) {
  const hasCustomLogger = typeof opts.logger === 'function';
  const logger = hasCustomLogger ? opts.logger : ((line) => console.log(line));
  const jobs = new JobManager(store, { maxConcurrent: opts.maxConcurrent ?? 2, logger });
  registerJobHandlers(jobs, store);
  const app = {
    store, jobs,
    manualSessions: createManualSessionStore(),
    singleValidating: false,
    debugBusy: false,
    evidenceBusy: false,
    repairState: { running: false, id: null, phase: '', detail: '', started_at: null },
    repairAbort: null,
    repairPreview: new Map(),
    logger,
    degraded: false,
    degradedReasons: [],
    recoveryError: null,
    recoveredJobs: [],
  };
  if (opts.recover !== false) {
    try {
      app.recoveredJobs = jobs.recover();
    } catch (e) {
      app.degraded = true;
      app.degradedReasons.push('JOB_RECOVERY_FAILED');
      app.recoveryError = e && e.message ? e.message : String(e);
      const line = '[jobs] 启动恢复失败，服务进入降级状态（JOB_RECOVERY_FAILED）：' + app.recoveryError;
      if (hasCustomLogger) {
        try { logger(line); } catch (_) {}
      } else {
        // 未传 logger 时也不能静默：默认以错误级别输出，明确提示服务已降级
        try { console.error(line); } catch (_) {}
      }
    }
  }
  return app;
}

function ensureJobsAvailable(app) {
  if (app && app.degraded) {
    throw new ApiError(503, 'SERVICE_DEGRADED', '任务恢复失败，服务处于降级状态，暂不接受新任务；请检查错误日志并重启服务');
  }
}

/** 从 Job 结果构建旧版 /api/library/validate 响应。 */
function legacyValidatePayload(job, items, store, days) {
  const results = [];
  for (const it of items) {
    if (it.status === 'done') {
      if (it.result) results.push(it.result);
      else results.push({ id: it.payload?.source_id ?? null, name: it.label, error: it.error || '任务项异常' });
    } else if (it.status === 'failed') {
      if (it.result) results.push(it.result);
      else results.push({ id: it.payload?.source_id ?? null, name: it.label, error: it.error || '任务项失败' });
    }
  }
  const successful = results.filter((r) => r && r.disposition === 'ENABLE' && r.verdict === 'valid').length;
  const stopped = job.status === 'cancelled' || Boolean(job.progress && job.progress.stopped);
  const payload = {
    scope: job.payload?.scope || 'all',
    total: Number(job.total) || 0,
    workers: Number(job.workers) || 1,
    stopped,
    completed: results.length,
    successful,
    results,
    stats: store.stats(days),
  };
  if (job.status === 'failed') {
    payload.error = job.error || { code: 'JOB_FAILED', message: '任务执行失败' };
  }
  return payload;
}

/** 构建一次校验任务（供旧接口与 /api/jobs 共用）。 */
function buildValidateJobSpec(store, body) {
  const scope = String(body.scope || 'all');
  if (!['all', 'due', 'successful', 'selected'].includes(scope)) {
    throw badRequest('scope 仅支持 all / due / successful / selected', 'VALIDATION_ERROR');
  }
  const days = [3, 7, 30].includes(Number(body.days)) ? Number(body.days) : 3;
  let rows;
  if (Array.isArray(body.items)) {
    rows = null;
  } else if (scope === 'due') rows = store.selectDue(days);
  else if (scope === 'selected') {
    if (body.ids !== undefined && !Array.isArray(body.ids)) throw badRequest('ids 必须是数组', 'VALIDATION_ERROR');
    rows = store.selectByIds(body.ids || []);
  } else if (scope === 'successful') rows = store.selectSuccessful();
  else rows = store.list();
  const workers = Math.max(1, Math.min(8, Number(body.workers) || 4));
  const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000));
  const scriptProbe = body.scriptProbe === true;
  const items = rows ? rows.map((row) => ({
    key: 'source-' + row.id, label: row.name, payload: { source_id: row.id },
  })) : body.items;
  if (!Array.isArray(items)) throw badRequest('items 必须是数组', 'VALIDATION_ERROR');
  const payload = { scope, days, workers, timeoutMs, scriptProbe, preserveSuccess: body.preserveSuccess !== false };
  return { type: 'validate', payload, items, workers, maxAttempts: body.maxAttempts, idempotencyKey: body.idempotencyKey || null, days };
}

/** 构建一次合并任务（供旧接口与 /api/jobs 共用）；契约校验在入队前完成。 */
function buildMergeJobSpec(store, body) {
  const rawGroups = Array.isArray(body.groups) ? body.groups
    : (body.source ? [{ ids: body.ids, source: body.source }] : []);
  if (!rawGroups.length) throw badRequest('缺少 groups（每项含 ids 与合并后的 source）', 'VALIDATION_ERROR');
  const groups = normalizeMergeGroups(rawGroups);
  const doValidate = body.validate !== false;
  const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 15000));
  const items = groups.map((g, i) => ({
    key: 'group-' + i,
    label: String(g.source.bookSourceName || `第 ${i + 1} 组`).slice(0, 160),
    payload: { group_index: i, ids: g.ids, source: g.source },
  }));
  return {
    type: 'apply_merge', payload: { validate: doValidate, timeoutMs, scriptProbe: body.scriptProbe === true },
    items, workers: 1, maxAttempts: body.maxAttempts, idempotencyKey: body.idempotencyKey || null, groups,
  };
}

async function createAndRunLegacyJob(app, spec) {
  ensureJobsAvailable(app);
  const { store, jobs } = app;
  const job = jobs.createJob({
    type: spec.type, payload: spec.payload, items: spec.items,
    workers: spec.workers, maxAttempts: spec.maxAttempts || 1, idempotencyKey: spec.idempotencyKey,
  });
  if (!job.deduped) jobs.enqueue(job.id);
  const done = await jobs.waitForJob(job.id);
  return { job: done, items: jobs.getJobItems(job.id) };
}

/** 解析列表筛选参数：status/group/type/auto/search 与前端 state.filters 同名同值。 */
function parseLibraryQuery(url) {
  const days = [3, 7, 30].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 3;
  const scope = url.searchParams.get('scope') || 'all';
  const sort = url.searchParams.get('sort') || 'manual';
  const filters = normalizeFilters({
    status: url.searchParams.get('status') || 'all',
    group: url.searchParams.get('group') || 'all',
    type: url.searchParams.get('type') || 'all',
    auto: url.searchParams.get('auto') || 'all',
    search: url.searchParams.get('search') || '',
  });
  return { days, scope, sort, filters };
}

/** 兼容旧 scope=successful/due 参数；新前端一律 scope=all。 */
function applyLegacyScope(items, scope, days) {
  if (scope === 'successful') return items.filter((x) => x.last_validated_at !== null && x.disposition === 'ENABLE' && x.verdict === 'valid');
  if (scope === 'due') return items.filter((x) => isDue(x, days));
  return items;
}

async function dispatch(req, res, app, ctx) {
  const store = app.store;
  const jobs = app.jobs;
  const url = new URL(req.url, 'http://127.0.0.1');
  let pathname = url.pathname;
  let apiVersion = API_VERSION;
  if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
    pathname = '/api' + pathname.slice('/api/v1'.length);
    apiVersion = API_VERSION;
    ctx.path = pathname;
    ctx.isV1 = true;
  }

  // ================= GET =================
  if (req.method === 'GET') {
    if (pathname === '/' || pathname === '/index.html') return serveStatic(ctx, res, 'index.html');

    if (pathname === '/api/meta') {
      return sendOk(res, ctx, {
        schema: store.schemaInfo(),
        runtime_db: store.dbPath,
        seed_db: SEED_DB,
        backup_dir: store.backupDir,
        auto_backup: store.opts.autoBackup !== false,
        backup_keep: store.opts.backupKeep,
        migration_report: store.migrationReport,
        degraded: Boolean(app.degraded),
        degraded_reasons: app.degradedReasons || [],
        recovery_error: app.recoveryError || null,
        features: ['unified-envelope', 'api-v1-alias', 'pagination', 'jobs', 'backups', 'migrations', 'transactions'],
        api_versions: [API_VERSION],
      });
    }

    if (pathname === '/api/library' || pathname === '/api/library/stats') {
      const { days, scope, sort, filters } = parseLibraryQuery(url);
      if (pathname.endsWith('/stats')) {
        return sendOk(res, ctx, memoLibrary(store, `stats|${days}`, () => ({ stats: store.stats(days) })));
      }
      const hasPage = url.searchParams.has('page') || url.searchParams.has('pageSize');
      if (hasPage) {
        const pageSize = Math.max(1, Math.min(500, Number(url.searchParams.get('pageSize')) || 50));
        const pageRaw = url.searchParams.get('page') || '';
        // 缓存键不含 page：按 scope/days/sort/filters 缓存全量过滤结果，翻页只切片，避免每翻一页全量重算
        const scoped = memoLibrary(store, `lib|scoped|${days}|${scope}|${sort}`, () => (
          applyLegacyScope(store.listForFilter({ sort, summary: true }).map(briefItem), scope, days)
        ));
        const filterKey = `${days}|${scope}|${sort}|${JSON.stringify(filters)}`;
        const matched = memoLibrary(store, `lib|matched|${filterKey}`, () => filterItems(scoped, filters));
        const meta = memoLibrary(store, `lib|meta|${filterKey}`, () => {
          // stats/groups 只依赖数据版本与 days，不随筛选条件变化：单独缓存，切换筛选时不重复统计
          const stats = memoLibrary(store, `lib|stats|${days}`, () => store.stats(days));
          const groups = memoLibrary(store, 'lib|groups', () => store.groupStats());
          const facets = computeFacets(scoped, filters, stats, groups);
          return { stats, groups, facets };
        });
        const total = matched.length;
        const pages = Math.max(1, Math.ceil(total / pageSize));
        const page = Math.min(Math.max(1, Number(pageRaw) || 1), pages);
        const items = matched.slice((page - 1) * pageSize, page * pageSize);
        const pagination = { page, page_size: pageSize, total, pages };
        const data = { items, stats: meta.stats, groups: meta.groups, facets: meta.facets, pagination };
        return sendOk(res, ctx, data, { meta: { pagination } });
      }
      const data = memoLibrary(store, `lib|all|${days}|${scope}|${sort}|${JSON.stringify(filters)}`, () => ({
        items: store.list({ scope, days, search: filters.search, sort }).map(briefItem),
        stats: store.stats(days),
        groups: store.groupStats(),
      }));
      return sendOk(res, ctx, data);
    }
    if (pathname === '/api/library/ids') {
      const { days, scope, sort, filters } = parseLibraryQuery(url);
      const scoped = memoLibrary(store, `lib|scoped|${days}|${scope}|${sort}`, () => (
        applyLegacyScope(store.listForFilter({ sort, summary: true }).map(briefItem), scope, days)
      ));
      const filterKey = `${days}|${scope}|${sort}|${JSON.stringify(filters)}`;
      const matched = memoLibrary(store, `lib|matched|${filterKey}`, () => filterItems(scoped, filters));
      return sendOk(res, ctx, { ids: matched.map((x) => x.id), total: matched.length });
    }
    if (pathname === '/api/library/options') {
      const data = memoLibrary(store, 'options', () => ({
        items: store.listForFilter({ sort: 'manual', summary: true }).map((x) => ({
          id: x.id, name: x.name, url: x.url,
          successful: x.last_validated_at !== null && x.disposition === 'ENABLE' && x.verdict === 'valid',
        })),
      }));
      return sendOk(res, ctx, data);
    }
    if (pathname === '/api/library/groups') {
      return sendOk(res, ctx, memoLibrary(store, 'groups', () => ({ groups: store.groupStats() })));
    }
    if (pathname === '/api/library/validate/status') {
      const active = jobs.getActiveJob(['validate']);
      const job = active || jobs.getLatestJob({ type: 'validate' });
      return sendOk(res, ctx, { progress: buildProgressFromJob(job) }, { meta: job ? { job_id: job.id } : null });
    }
    if (pathname === '/api/library/repair/status') {
      const p = app.repairState || { running: false };
      return sendOk(res, ctx, {
        progress: { ...p, elapsed_ms: p.started_at ? Date.now() - Date.parse(p.started_at) : 0 },
      });
    }
    const mLib = pathname.match(/^\/api\/library\/(\d+)$/);
    if (mLib) {
      const row = store.get(Number(mLib[1]));
      if (!row) throw notFound('记录不存在');
      // 补全前端详情/编辑依赖的派生字段（successful / error_label / error_type / type_label 等），
      // 同时完整保留原始行（source / log_md / prompt_md / report_json 等）。
      return sendOk(res, ctx, { item: { ...row, ...briefItem(row) } }, { allowRuleTokens: true });
    }

    if (pathname === '/api/backup') {
      const backups = store.listBackups();
      return sendOk(res, ctx, {
        backups, backup_dir: store.backupDir, keep: store.opts.backupKeep, count: backups.length,
      });
    }

    if (pathname === '/api/jobs') {
      const type = url.searchParams.get('type') || null;
      const statusRaw = url.searchParams.get('status');
      const status = statusRaw ? statusRaw.split(',').map((s) => s.trim()).filter(Boolean) : null;
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 50));
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const out = jobs.listJobs({ type, status, limit, offset });
      return sendOk(res, ctx, out);
    }
    const mJob = pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (mJob) {
      const job = jobs.getJob(decodeURIComponent(mJob[1]), { withItems: true });
      if (!job) throw new ApiError(404, 'JOB_NOT_FOUND', '任务不存在');
      return sendOk(res, ctx, { job });
    }

    if (pathname === '/api/session/manual') {
      return sendOk(res, ctx, { ttl_ms: MANUAL_SESSION_TTL_MS, sessions: app.manualSessions.list() });
    }

    if (pathname.startsWith('/api/')) throw notFound('接口不存在');
    if (pathname.startsWith('/') && !pathname.includes('..')) return serveStatic(ctx, res, pathname.slice(1));
    throw notFound();
  }

  // ================= DELETE =================
  if (req.method === 'DELETE') {
    if (pathname === '/api/session/manual') {
      const cleared = app.manualSessions.clear(url.searchParams.get('origin') || null);
      return sendOk(res, ctx, { cleared });
    }
    const mJobDel = pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (mJobDel) {
      const id = decodeURIComponent(mJobDel[1]);
      const job = jobs.getJob(id);
      if (!job) throw new ApiError(404, 'JOB_NOT_FOUND', '任务不存在');
      if (!JOB_TERMINAL.has(job.status)) throw conflict('任务进行中，无法删除；请先取消', 'JOB_ACTIVE');
      store.withTransaction(() => {
        jobs.db.prepare('DELETE FROM jobs WHERE id=?').run(id);
      });
      return sendOk(res, ctx, { deleted: true, id });
    }
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
  }

  // ================= POST =================
  if (req.method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');

  let body;
  try { body = await readJson(req); }
  catch (e) {
    if (e instanceof ApiError) return sendFail(res, ctx, e.status, e.code, e.message, e.details);
    throw e;
  }

  // 分页后跨页保留选择：仅核验已勾选 id 是否仍存在，避免幽灵 id 影响批量操作
  if (pathname === '/api/library/selection/valid') {
    if (!Array.isArray(body.ids)) throw badRequest('ids 必须是数组', 'VALIDATION_ERROR');
    const ids = [...new Set(body.ids.map(Number).filter(Number.isInteger))].slice(0, 5000);
    const valid = new Set(ids.length ? store.selectByIds(ids).map((x) => x.id) : []);
    return sendOk(res, ctx, { ids: ids.filter((id) => valid.has(id)) });
  }

  // ---- 向导：提取 / 单条校验 / prompt / 证据 ----
  if (pathname === '/api/extract') {
    const mode = String(body.mode || 'url');
    let source;
    let notes = [];
    let extra = {};
    if (mode === 'source') {
      let parsed = body.source;
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch (_) { throw badRequest('书源不是合法 JSON', 'INVALID_JSON'); }
      }
      if (!parsed) throw badRequest('请粘贴单条书源 JSON');
      if (Array.isArray(parsed)) {
        if (parsed.length !== 1) throw badRequest(`一次只支持单条书源，收到 ${parsed.length} 条，请拆分后逐条提交`);
        source = parsed[0];
      } else source = parsed;
      if (!source || typeof source !== 'object' || Array.isArray(source)) throw badRequest('书源必须是 JSON 对象');
    } else if (mode === 'url' || mode === 'html') {
      const strategy = ['auto', 'extract', 'library'].includes(body.strategy) ? body.strategy : 'auto';
      const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000));
      const pool = await buildCandidates({
        url: body.url, html: body.html, strategy, timeoutMs,
        lookup: body.url ? (u, o) => lookupCandidateSources(store, u, o) : null,
      });
      const selected = pool.candidates.find((c) => c.id === pool.selected) || null;
      source = selected ? selected.source : null;
      notes = pool.notes.length ? pool.notes : (selected ? selected.notes : []);
      const ei = pool.extract_info || {};
      extra = {
        candidates: pool.candidates,
        selected: pool.selected,
        selected_reason: pool.selected_reason,
        recommended_ids: pool.recommended_ids,
        tied: pool.tied,
        lookup_meta: pool.lookup_meta,
        strategy: pool.strategy,
        charset: ei.charset || '',
        title: ei.title || (selected ? selected.name : ''),
        sourceUrl: ei.sourceUrl || '',
        jsonApi: Boolean(ei.jsonApi),
        formMethod: ei.formMethod || '',
      };
    } else {
      throw badRequest('mode 仅支持 url / html / source');
    }
    return sendOk(res, ctx, { source, notes, s0: source ? validateS0(source) : ['无可用候选'], ...extra });
  }

  // 单条候选重新提取 / 重新校验（不写库）
  if (pathname === '/api/extract/retry') {
    const url = String(body.url || '').trim();
    const origin = String(body.origin || '').toUpperCase();
    const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000));
    const candidateId = String(body.candidate_id || body.id || '');
    let candidate = null;
    if (origin === 'C') {
      if (!url && !body.html) throw badRequest('重新现场提取需要 url 或 html');
      let info;
      try { info = await extractFromInput({ url, html: body.html, useTemplate: false }); }
      catch (e) { throw badRequest('现场提取失败：' + String(e.message || e)); }
      candidate = {
        id: candidateId || 'C', origin: 'C', origin_label: '现场提取',
        library_id: null, protected: false, name: info.title || '', url,
        source: info.draft, notes: info.notes || [], reasons: [], score: null,
        replaced_fields: [], budget_exceeded: false, check: null,
      };
    } else if (origin === 'A' || origin === 'B') {
      if (!url) throw badRequest('重新查库需要 url');
      const found = lookupCandidateSources(store, url, { threshold: 0.7 });
      const list = origin === 'A' ? found.exact : found.similar;
      const row = list.find((r) => candidateId === `${origin}-${r.id}` || String(body.library_id) === String(r.id)) || list[0];
      if (!row) throw notFound('源库中未找到可复用的候选');
      candidate = {
        id: candidateId || `${origin}-${row.id}`, origin,
        origin_label: origin === 'A' ? '库内精确复用' : '相似框架参考',
        library_id: row.id, protected: Boolean(row.protected),
        name: row.name, url: row.url, source: row.source,
        notes: [origin === 'A' ? `重新复用库内同 host 源 #${row.id}` : `重新以相似源 #${row.id} 为骨架（仅替换 bookSourceUrl）`],
        reasons: row.reasons || [], score: row.score ?? null,
        replaced_fields: row.replaced_fields || [], budget_exceeded: false, check: null,
      };
    } else if (body.source && typeof body.source === 'object' && !Array.isArray(body.source)) {
      candidate = {
        id: candidateId || 'CUSTOM', origin: String(body.origin || 'EDITED'), origin_label: '编辑候选',
        library_id: Number(body.library_id) || null, protected: false,
        name: body.source.bookSourceName || '', url: body.source.bookSourceUrl || url,
        source: body.source, notes: [], reasons: [], score: null,
        replaced_fields: [], budget_exceeded: false, check: null,
      };
    } else throw badRequest('origin 仅支持 A / B / C，或提供 source 重校验');
    candidate.check = await validateCandidate(candidate, { timeoutMs });
    return sendOk(res, ctx, { candidate, s0: validateS0(candidate.source) });
  }

  // 多候选草稿（仅内存态，不写入 sources/*.json 或主导入文件）
  if (pathname === '/api/candidate-drafts') {
    const action = String(body.action || 'list');
    const TTL_MS = 6 * 3600 * 1000;
    const now = Date.now();
    if (!app.candidateDrafts) app.candidateDrafts = new Map();
    for (const [k, v] of app.candidateDrafts) if (now - (v.at || 0) > TTL_MS) app.candidateDrafts.delete(k);
    if (action === 'save') {
      const list = Array.isArray(body.candidates) ? body.candidates : [];
      if (!list.length || list.length > 20) throw badRequest('草稿需包含 1–20 条候选');
      const id = crypto.randomBytes(6).toString('hex');
      const draft = {
        id, at: now, url: String(body.url || ''), selected: body.selected || null,
        candidates: list.map((c) => ({
          id: c.id, origin: c.origin, origin_label: c.origin_label || '',
          library_id: c.library_id ?? null, protected: Boolean(c.protected),
          name: c.name || '', url: c.url || '', source: c.source,
          notes: Array.isArray(c.notes) ? c.notes : [],
          reasons: Array.isArray(c.reasons) ? c.reasons : [],
          score: c.score ?? null, check: c.check || null,
        })),
      };
      app.candidateDrafts.set(id, draft);
      return sendOk(res, ctx, { draft_id: id, count: list.length, at: now });
    }
    if (action === 'load') {
      const draft = app.candidateDrafts.get(String(body.draft_id || ''));
      if (!draft) throw notFound('草稿不存在或已过期');
      return sendOk(res, ctx, { draft });
    }
    if (action === 'delete') {
      const deleted = app.candidateDrafts.delete(String(body.draft_id || ''));
      return sendOk(res, ctx, { deleted });
    }
    const drafts = [...app.candidateDrafts.values()].sort((a, b) => b.at - a.at)
      .map(({ id, at, url, selected, candidates }) => ({ id, at, url, selected, count: candidates.length }));
    return sendOk(res, ctx, { drafts });
  }

  if (pathname === '/api/validate') {
    if (app.singleValidating || jobs.hasActiveJob(['validate', 'apply_merge'])) {
      throw conflict('已有校验任务进行中，请稍候', 'BUSY');
    }
    const source = body.source;
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw badRequest('source 必须是单条书源对象');
    app.singleValidating = true;
    try {
      const s0 = validateS0(source);
      const result = s0.length
        ? {
            verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
            stage_matrix: {}, all_four_pass: false, kuyue_groups: [], kuyue_invalid_group_names: [],
            sandbox_events: [], steps: [], log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }],
            evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0,
          }
        : await checkSource(source, {
            timeoutMs: Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000)),
            scriptProbe: body.scriptProbe === true,
          });
      result.source_url = source.source_url || source.bookSourceUrl;
      const notes = Array.isArray(body.extractNotes) ? body.extractNotes : [];
      const prompt = buildPrompt({ source, result, extractNotes: notes, scope: body.scope === 'rules_only' || body.scope === 'compact' ? body.scope : 'full', goal: body.goal || '' });
      const logMd = makeLogMd(source, result, notes);
      assertNoPlaintextSecrets(logMd);
      let library = null;
      const libId = Number(body.libraryId);
      if (Number.isInteger(libId) && libId > 0 && store.get(libId)) {
        library = store.withTransaction(() => {
          try { store.updateSource(libId, source); } catch (_) { /* 身份冲突等保存失败不阻断校验 */ }
          const saved = store.recordValidation(libId, result, { logMd, promptMd: prompt, failGroup: failGroupLabel(result) });
          return saved ? briefItem(saved) : null;
        });
      }
      return sendOk(res, ctx, { source, result, logMd, prompt, s0, library });
    } finally { app.singleValidating = false; }
  }

  if (pathname === '/api/prompt') {
    const { source, result, extractNotes = [], scope, goal } = body;
    if (!source || !result) throw badRequest('缺少 source 或 result');
    const useKnowledge = body.includeKnowledge === true;
    const prompt = buildPrompt({
      source, result, extractNotes,
      scope: scope === 'rules_only' || scope === 'compact' ? scope : 'full',
      goal: goal || '', includeKnowledge: useKnowledge,
    });
    return sendOk(res, ctx, { prompt, knowledge_sections: useKnowledge ? selectKnowledgeSections(result) : [] });
  }

  if (pathname === '/api/evidence') {
    if (app.evidenceBusy) throw conflict('证据登记进行中，请稍候', 'BUSY');
    if (!body.source || typeof body.source !== 'object') throw badRequest('缺少单条书源 source');
    if (!['pass', 'fail'].includes(String(body.result || ''))) throw badRequest('result 仅支持 pass 或 fail');
    app.evidenceBusy = true;
    const tmp = path.join(os.tmpdir(), `booksource-evidence-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`);
    try {
      fs.writeFileSync(tmp, JSON.stringify({ ...body, source: body.source }), 'utf-8');
      const out = await runEvidenceCli(['record', '--payload', tmp, '--store', EVIDENCE_STORE]);
      if (out.code !== 0) throw new ApiError(400, 'EVIDENCE_FAILED', (out.stderr || out.stdout || '证据登记失败').trim());
      const parsed = JSON.parse(out.stdout);
      return sendOk(res, ctx, parsed, { legacy: { data: parsed } });
    } finally {
      app.evidenceBusy = false;
      try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    }
  }

  if (pathname === '/api/evidence/status') {
    const out = await runEvidenceCli(['status', '--store', EVIDENCE_STORE]);
    if (out.code !== 0) throw new ApiError(400, 'EVIDENCE_STATUS_FAILED', (out.stderr || out.stdout || '证据状态读取失败').trim());
    const parsed = JSON.parse(out.stdout);
    const message = out.stderr.trim();
    return sendOk(res, ctx, parsed, { legacy: { data: parsed, ...(message ? { message } : {}) } });
  }

  // ---- 源库导入 / 批量校验 / 分组 / 编辑 / 合并 / 导出 / 删除 ----
  if (pathname === '/api/library/import') {
    const mode = String(body.mode || 'url');
    if (mode === 'source') {
      let parsed = body.sources !== undefined ? body.sources : body.source;
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed); } catch (_) { throw badRequest('书源不是合法 JSON', 'INVALID_JSON'); }
      }
      const list = Array.isArray(parsed) ? parsed : [parsed];
      if (!list.length) throw badRequest('没有可导入的书源');
      if (list.length > 200) throw badRequest('单次最多导入 200 条书源，请分批提交');
      const saved = [], errors = [];
      store.withTransaction(() => {
        list.forEach((s, i) => {
          try { saved.push(store.upsert({ source: s, origin: 'upload' })); }
          catch (e) { errors.push({ index: i, name: s && s.bookSourceName ? s.bookSourceName : '', message: String(e.message || e) }); }
        });
      });
      if (!saved.length) throw badRequest('全部书源导入失败：' + (errors[0]?.message || '契约不合法'), 'VALIDATION_ERROR', { errors });
      const items = saved.map(briefItem);
      const stats = store.stats();
      if (items.length === 1 && body.sources === undefined && !Array.isArray(body.source)) {
        return sendOk(res, ctx, { item: items[0], stats });
      }
      return sendOk(res, ctx, { items, count: items.length, errors, stats });
    }
    let source, notes = [], template = '', origin = 'web';
    if (mode === 'url' || mode === 'html') {
      const info = await extractFromInput({ url: body.url, html: body.html, useTemplate: body.useTemplate !== false });
      source = info.draft;
      notes = info.notes || [];
      template = info.template || 'generic';
      origin = mode;
    } else {
      throw badRequest('mode 仅支持 url / html / source');
    }
    const saved = store.upsert({ source, origin, notes, template });
    return sendOk(res, ctx, { item: briefItem(saved), stats: store.stats() });
  }

  // 客户端校验结果只读预览（对齐 CLI merge-client 的匹配规划；不在 Web 端直接改成功基线）
  if (pathname === '/api/library/merge-client/plan') {
    let sources = body.sources ?? body.source;
    if (typeof sources === 'string') {
      try { sources = JSON.parse(sources); } catch (_) { throw badRequest('客户端书源不是合法 JSON', 'INVALID_JSON'); }
    }
    if (!Array.isArray(sources) || !sources.length) throw badRequest('请提供客户端导出的书源 JSON 数组');
    const plan = planClientMerge(sources, store.listLite(), { groupOnly: body.groupOnly === true });
    return sendOk(res, ctx, {
      summary: plan.summary,
      entries: plan.entries.slice(0, 100),
      unmatched: plan.unmatched.slice(0, 50),
      note: '仅预览匹配规划；写回请使用 CLI merge-client 并人工确认，Web 端不自动改写成功基线',
    });
  }

  // 双引擎对照诊断（只读）：第二引擎仅作补充证据，永不接管 ENABLE 门禁
  if (pathname === '/api/debug/compare') {
    let source = body.source;
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      assertNoPlaintextSecrets(JSON.stringify(source), { allowRuleTokens: true });
    } else if (body.id !== undefined) {
      const row = store.get(Number(body.id));
      if (!row) throw notFound('书源不存在');
      source = row.source;
    } else throw badRequest('缺少 source 或 id');
    const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeout_ms || body.timeoutMs) || 10000));
    const evaluated = await evaluateLibraryRow({ source, notes: '' }, { timeoutMs });
    const r = evaluated.result;
    const sm = r.stage_matrix || {};
    const primaryHit = ['search', 'discovery'].some((k) => sm[k] && sm[k].status === 'passed' && /命中首条书/.test(sm[k].reason || ''));
    const secondary = await fanhuaAdapter.runComparison(source, { timeoutMs });
    return sendOk(res, ctx, {
      saved_to_library: false,
      enable_written: false,
      primary: {
        status: r.verdict, error_kind: r.error_kind, all_four_pass: Boolean(r.all_four_pass),
        elapsed_ms: r.duration_ms, real_hit: primaryHit,
      },
      secondary,
      union_hit: primaryHit || secondary.real_hit === true,
      secondary_evidence_only: !primaryHit && secondary.real_hit === true,
    });
  }

  // Legado ↔ 异次元字段映射预览（纯函数，只读，不写库）
  if (pathname === '/api/convert') {
    const source = body.source;
    if (!source || typeof source !== 'object' || Array.isArray(source)) throw badRequest('缺少单条书源对象');
    const out = convertSource(source);
    return sendOk(res, ctx, { ...out, from_format: detectFormat(source) }, { allowRuleTokens: true });
  }

  // 一次性人工验证会话：用户在浏览器完成人机验证后主动提供 Cookie，仅内存态、不回显
  if (pathname === '/api/session/manual') {
    const saved = app.manualSessions.set({
      origin: body.origin, cookie: body.cookie, userAgent: body.user_agent || body.userAgent,
    });
    return sendOk(res, ctx, {
      ...saved, ttl_ms: MANUAL_SESSION_TTL_MS,
      note: '会话仅保存在服务端内存，不写库、不写日志、不回显；15 分钟或服务重启后失效',
    });
  }

  // 只读分阶段调试台：对齐 FanhuaAwA run_source_tests 契约（step_filter / status / elapsed_ms / sample_count / output_preview）
  // 复用 checkSource 全链路，但不写库、不改成功时间；空结果不计 sample_count，避免把假阳性当通过。
  if (pathname === '/api/debug/stage') {
    if (app.debugBusy || app.singleValidating || jobs.hasActiveJob(['validate', 'apply_merge'])) {
      throw conflict('已有校验或修复任务进行中，请稍候', 'BUSY');
    }
    let source = body.source;
    let id = null;
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      assertNoPlaintextSecrets(JSON.stringify(source), { allowRuleTokens: true });
    } else if (body.id !== undefined) {
      id = Number(body.id);
      const row = Number.isInteger(id) && id > 0 ? store.get(id) : null;
      if (!row) throw notFound('书源不存在');
      source = row.source;
    } else throw badRequest('缺少 source 或 id');

    const allowedSteps = new Set(['search', 'discovery', 'info', 'toc', 'content', 'explore']);
    const filter = body.step_filter === undefined || body.step_filter === 'all'
      ? null
      : String(body.step_filter).split(',').map((s) => s.trim()).filter((s) => allowedSteps.has(s));
    if (body.step_filter !== undefined && body.step_filter !== 'all' && !filter?.length) {
      throw badRequest('step_filter 仅支持 search / discovery / info / toc / content / explore');
    }
    const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeout_ms || body.timeoutMs) || 10000));
    const useManualSession = body.use_manual_session === true || body.useManualSession === true;
    const sessionCookies = useManualSession ? app.manualSessions.cookiesMap() : null;
    let sessionOrigin = '';
    try { sessionOrigin = new URL(String(source.bookSourceUrl || '').trim()).origin; } catch (_) {}
    const sessionUserAgent = useManualSession ? app.manualSessions.userAgentFor(sessionOrigin) : '';
    app.debugBusy = true;
    const ac = new AbortController();
    try {
      const evaluated = await evaluateLibraryRow({ source, notes: '' }, {
        timeoutMs, signal: ac.signal, scriptProbe: body.script_probe === true || body.scriptProbe === true,
        sessionCookies, sessionUserAgent,
      });
      const r = evaluated.result;
      const sm = r.stage_matrix || {};
      const stages = filter ? filter : Object.keys(sm);
      const selected = Object.fromEntries(stages.filter((k) => sm[k]).map((k) => [k, sm[k]]));
      const matched = Object.values(selected).filter((c) => c && c.status === 'passed' && /命中首条书/.test(c.reason || ''));
      const sampleCount = matched.length
        ? matched.length
        : ((r.steps || []).some((s) => s.status === 'passed' && Number(s.hits) > 0) ? 1 : 0);
      const preview = matched[0]?.reason || (r.steps || []).find((s) => s.status === 'passed' && s.value)?.value || '';
      const failed = Array.isArray(r.failed_stages) ? r.failed_stages : failedStages(sm);
      const manualBlockKinds = new Set(['CF_CHALLENGE', 'ANTI_CRAWL_BLOCK', 'HTTP_403']);
      const stageBlocked = Object.values(sm).some((c) => c && manualBlockKinds.has(c.error_kind));
      const manualVerificationHint = (manualBlockKinds.has(r.error_kind) || stageBlocked
        || needsManualBrowserVerification(source))
        ? '请在浏览器完成站点人机验证后，使用「人工验证后继续」传入会话 Cookie 再校验（仅内存态，不写库）'
        : null;
      let manualSessionUsed = false;
      if (useManualSession && sessionCookies) {
        try { manualSessionUsed = sessionCookies.has(new URL(sessionOrigin).origin); } catch (_) {}
      }
      return sendOk(res, ctx, {
        id, step_filter: filter ? filter.join(',') : 'all', saved_to_library: false,
        status: r.verdict, verdict: r.verdict, disposition: r.disposition, error_kind: r.error_kind,
        all_four_pass: Boolean(r.all_four_pass),
        elapsed_ms: r.duration_ms, sample_count: sampleCount,
        output_preview: String(preview).slice(0, 200),
        failed_stages: failed,
        stage_matrix: selected,
        steps: r.steps || [], log: r.log || [],
        prompt_md: evaluated.promptMd,
        manual_verification_hint: manualVerificationHint,
        manual_session_used: manualSessionUsed,
      });
    } finally {
      app.debugBusy = false;
    }
  }

  if (pathname === '/api/library/validate') {
    ensureJobsAvailable(app);
    jobConflictIfActive(jobs, app);
    const spec = buildValidateJobSpec(store, body);
    const { job, items } = await createAndRunLegacyJob(app, spec);
    const payload = legacyValidatePayload(job, items, store, spec.days);
    return sendOk(res, ctx, payload, { meta: { job_id: job.id, job_status: job.status } });
  }

  if (pathname === '/api/library/validate/stop') {
    const active = jobs.getActiveJob(['validate', 'apply_merge']);
    if (!active) return sendOk(res, ctx, { stopped: false, message: '当前没有进行中的校验' });
    const r = jobs.cancelJob(active.id);
    if (!r || !r.changed) return sendOk(res, ctx, { stopped: false, message: '当前没有进行中的校验' });
    return sendOk(res, ctx, {
      stopped: true, job_id: active.id,
      message: '已请求停止，正在中断在途请求并保留已完成结果',
    });
  }

  // 单条书源修复：重新抓取网页生成候选，按空缺/失败环节补规则，校验通过才写库
  if (pathname === '/api/library/repair') {
    if (app.singleValidating || jobs.hasActiveJob(['validate', 'apply_merge'])) {
      throw conflict('已有校验任务进行中，请稍候', 'BUSY');
    }
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('缺少合法的 id');
    app.singleValidating = true;
    const ac = new AbortController();
    app.repairAbort = ac;
    app.repairState = { running: true, id, phase: 'start', detail: '准备修复…', started_at: new Date().toISOString() };
    try {
      const out = await repairSource({
        store, id, url: body.url, scriptProbe: body.scriptProbe === true,
        apply: body.apply !== false, timeoutMs: body.timeoutMs, signal: ac.signal,
        onProgress: (phase, detail) => { app.repairState = { ...app.repairState, running: true, phase, detail }; },
      });
      if (out.reason === 'NOT_FOUND') throw notFound('书源不存在');
      const evaluated = out.candidates || [];
      const preview = evaluated.find((c) => c.ok) || null;
      if (preview && body.apply === false) {
        app.repairPreview.set(id, {
          candidate: preview.candidate, result: preview.result, key: preview.key,
          notes: out.notes || [], at: Date.now(),
        });
        // 仅保留最近 20 条预览，避免长时间运行内存增长
        if (app.repairPreview.size > 20) {
          const oldest = [...app.repairPreview.keys()].sort((a, b) => app.repairPreview.get(a).at - app.repairPreview.get(b).at)[0];
          app.repairPreview.delete(oldest);
        }
      }
      return sendOk(res, ctx, {
        ...out,
        saved: out.saved ? briefItem(out.saved) : null,
        error_label: out.result ? failGroupLabel(out.result) : null,
        failed_stages: out.result ? failedStageNames(out.result) : [],
      });
    } finally {
      app.singleValidating = false;
      app.repairAbort = null;
      app.repairState = { running: false, id: null, phase: '', detail: '', started_at: null };
    }
  }

  if (pathname === '/api/library/repair/stop') {
    if (!app.repairAbort || !app.repairState?.running) return sendOk(res, ctx, { stopped: false, message: '当前没有进行中的修复' });
    app.repairAbort.abort();
    app.repairState = { ...app.repairState, phase: 'cancelling', detail: '正在中断修复…' };
    return sendOk(res, ctx, { stopped: true, message: '已请求取消修复，正在中断在途请求' });
  }

  // 预览确认后写库：只接受服务端刚才校验通过的候选，不信任前端传入候选内容，不重复联网校验
  if (pathname === '/api/library/repair/apply') {
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('缺少合法的 id');
    const preview = app.repairPreview.get(id);
    if (!preview || Date.now() - preview.at > 10 * 60 * 1000) {
      throw badRequest('修复预览已过期或不存在，请重新点击「修复」生成候选', 'PREVIEW_EXPIRED');
    }
    if (!isSuccess(preview.result)) throw badRequest('该候选未通过校验，不能写库', 'VALIDATION_ERROR');
    app.repairPreview.delete(id);
    const logMd = makeLogMd(preview.candidate, preview.result, preview.notes || []);
    const promptMd = buildPrompt({ source: preview.candidate, result: preview.result, extractNotes: preview.notes || [] });
    assertNoPlaintextSecrets(logMd);
    const saved = store.withTransaction(() => {
      store.updateSource(id, preview.candidate);
      store.recordValidation(id, preview.result, { logMd, promptMd, failGroup: '' });
      return store.get(id);
    });
    return sendOk(res, ctx, { ok: true, saved_to_library: true, strategy: preview.key, saved: briefItem(saved) });
  }

  if (pathname === '/api/library/dedupe') {
    const threshold = Math.max(0.5, Math.min(1, Number(body.threshold) || 0.86));
    const includePreserved = body.include_preserved === true;
    const result = detectDuplicates(
      store.listForFilter({ sort: 'manual', summary: true, withSource: true }).map((row) => ({ ...briefItem(row), source: row.source })),
      { threshold },
    );
    const groups = includePreserved ? result.groups : result.groups.filter((g) => !g.preserved_collision);
    return sendOk(res, ctx, {
      threshold, include_preserved: includePreserved, groups,
      summary: {
        total_groups: groups.length,
        recommended_delete_count: groups.reduce((s, g) => s + g.recommended_delete_ids.length, 0),
        preserved_collision_hidden: result.groups.length - groups.length,
      },
    });
  }

  if (pathname === '/api/library/group') {
    const id = Number(body.id);
    if (!Number.isInteger(id)) throw badRequest('缺少合法的 id');
    const item = store.updateGroup(id, body.group);
    return sendOk(res, ctx, { item: briefItem(item), groups: store.groupStats() });
  }

  if (pathname === '/api/library/groups') {
    const action = String(body.action || '');
    let result;
    if (action === 'create') result = store.createGroup(body.name);
    else if (action === 'rename') result = store.renameGroup(body.from, body.to);
    else if (action === 'delete') result = store.deleteGroup(body.name, body.move_to);
    else if (action === 'reorder') result = store.reorderGroups(body.ordered_names || []);
    else throw badRequest('action 仅支持 create / rename / delete / reorder');
    return sendOk(res, ctx, { ...result, groups: store.groupStats() });
  }

  if (pathname === '/api/library/group/batch') {
    if (body.ids !== undefined && !Array.isArray(body.ids)) throw badRequest('ids 必须是数组');
    const rep = store.batchGroup({ ids: body.ids, action: body.action, group: body.group });
    return sendOk(res, ctx, { ...rep, groups: store.groupStats() });
  }

  if (pathname === '/api/library/reorder') {
    if (body.ordered_ids !== undefined && !Array.isArray(body.ordered_ids)) throw badRequest('ordered_ids 必须是数组');
    const rep = store.reorder(body.ordered_ids || []);
    // 前端保存顺序后会自行 refreshLib()，无需回传全量书源 brief（避免 1.4MB 响应与全表读取）
    return sendOk(res, ctx, rep);
  }

  if (pathname === '/api/library/update') {
    const id = Number(body.id);
    if (!Number.isInteger(id)) throw badRequest('缺少合法的 id');
    if (!body.source || typeof body.source !== 'object' || Array.isArray(body.source)) {
      throw badRequest('source 必须是单条书源对象');
    }
    const saved = store.updateSource(id, body.source);
    return sendOk(res, ctx, { item: briefItem(saved), rules_changed: saved.rules_changed, stats: store.stats() });
  }

  if (pathname === '/api/library/similar') {
    const threshold = Math.max(0.4, Math.min(1, Number(body.threshold) || 0.6));
    const excludeId = Number(body.exclude_id) || 0;
    let input = null;
    if (body.source && typeof body.source === 'object' && !Array.isArray(body.source)) {
      input = { name: body.source.bookSourceName, url: body.source.bookSourceUrl, type: body.source.bookSourceType, source: body.source };
    } else if (body.url) {
      input = { name: body.name || '', url: String(body.url), type: body.type };
    }
    if (!input || !input.url) throw badRequest('缺少 source 或 url');
    const rows = store.listForFilter({ sort: 'manual', summary: true, withSource: true }).filter((r) => r.id !== excludeId);
    const matches = findSimilar(input, rows.map((row) => ({ ...briefItem(row), source: row.source })), { threshold });
    return sendOk(res, ctx, {
      total: matches.length, threshold,
      items: matches.map(({ item, reasons, score }) => ({
        id: item.id, name: item.name, url: item.url, type: item.type, type_label: item.type_label,
        group_name: item.group_name, successful: item.successful, last_validated_at: item.last_validated_at,
        verdict: item.verdict, disposition: item.disposition, error_label: item.error_label,
        origin: item.origin, template: item.template, reasons, score, rules: ruleSummary(item.source),
      })),
    });
  }

  if (pathname === '/api/library/merge-prompt') {
    const rawGroups = Array.isArray(body.groups) ? body.groups : [];
    const groups = [];
    for (const g of rawGroups) {
      const isPlain = Array.isArray(g);
      const ids = (isPlain ? g : (g && Array.isArray(g.ids) ? g.ids : [])).map(Number).filter(Number.isInteger);
      const draft = !isPlain && g && g.source && typeof g.source === 'object' && !Array.isArray(g.source) ? g.source : null;
      const rows = ids.map((id) => store.get(id)).filter(Boolean);
      if (!rows.length && !draft) continue;
      groups.push({ ids, reasons: !isPlain && Array.isArray(g.reasons) ? g.reasons : [], draft, rows });
    }
    if (!groups.length) throw badRequest('缺少要合并的书源 ids 或 source');
    const prompt = buildMergePrompt(groups, { goal: String(body.goal || '') });
    return sendOk(res, ctx, {
      prompt, group_count: groups.length,
      source_count: groups.reduce((s, g) => s + g.rows.length + (g.draft ? 1 : 0), 0),
    });
  }

  if (pathname === '/api/library/apply-merge') {
    ensureJobsAvailable(app);
    jobConflictIfActive(jobs, app);
    const spec = buildMergeJobSpec(store, body);
    const { job, items } = await createAndRunLegacyJob(app, spec);
    const applied = items.filter((it) => it.status === 'done' && it.result).map((it) => it.result);
    return sendOk(res, ctx, {
      applied, stats: store.stats(),
      ...(job.status === 'failed' ? { error: job.error } : {}),
    }, { meta: { job_id: job.id, job_status: job.status } });
  }

  if (pathname === '/api/library/export') {
    const scope = String(body.scope || 'selected');
    const items = scope === 'successful' ? store.selectSuccessful() : store.selectByIds(body.ids || []);
    const exported = store.exportJson(items);
    // 本机源库导出与 GET /api/library/:id 同一信任边界：规则内嵌站点公开 API 的 token= 字面值保真导出；
    // PAT / ghp_ / Bearer / JWT / session= / Cookie: 等强凭据形态仍由 sendOk 默认 fail-closed 阻断。
    const st = scope === 'successful' ? store.stats() : null;
    const basis = st ? {
      local_four_pass: st.successful_local,
      client_evidence: st.successful_client,
      imported_baseline: st.successful_baseline,
      diagnostic_protected: st.successful_diagnostic,
    } : null;
    return sendOk(res, ctx, { scope, count: exported.length, basis, items: exported }, { allowRuleTokens: true });
  }

  if (pathname === '/api/library/delete') {
    if (body.ids !== undefined && !Array.isArray(body.ids)) throw badRequest('ids 必须是数组');
    const ids = (body.ids || []).map(Number).filter(Number.isInteger);
    const protectedIds = ids.filter((id) => {
      const row = store.get(id);
      return row && row.last_validated_at_ms !== null && row.last_validated_at_ms !== undefined;
    });
    const deletable = ids.filter((id) => !protectedIds.includes(id));
    const deleted = store.delete(deletable);
    return sendOk(res, ctx, { deleted, protected_ids: protectedIds, stats: store.stats() });
  }

  // ---- Job Manager API ----
  if (pathname === '/api/jobs') {
    // 幂等优先：网络重试可能发生在原任务仍在运行时，必须先查幂等键并直接返回原任务，
    // 不能先被活动任务冲突检查拦截成 409。createJob 内部仍会用唯一幂等索引原子兜底并发竞争。
    const idemKey = body.idempotencyKey ? String(body.idempotencyKey) : null;
    if (idemKey) {
      const existing = jobs.getJobByIdempotencyKey(idemKey);
      if (existing) {
        const reqType = String(body.type || '').trim();
        if (reqType && reqType !== existing.type) {
          throw conflict('幂等键已被其他类型任务使用', 'IDEMPOTENCY_CONFLICT');
        }
        const full = jobs.getJob(existing.id, { withItems: true });
        return sendOk(res, ctx, { job: full, deduped: true }, { status: 200 });
      }
    }
    ensureJobsAvailable(app);
    const type = String(body.type || '').trim();
    if (!type) throw badRequest('缺少任务类型 type');
    if (!jobs.handlers.has(type)) throw badRequest('未注册的任务类型：' + type, 'VALIDATION_ERROR');
    let spec;
    if (type === 'validate') {
      jobConflictIfActive(jobs, app);
      const s = buildValidateJobSpec(store, body);
      spec = { type, payload: s.payload, items: s.items, workers: s.workers, maxAttempts: s.maxAttempts || 1, idempotencyKey: s.idempotencyKey };
    } else if (type === 'apply_merge') {
      jobConflictIfActive(jobs, app);
      const s = buildMergeJobSpec(store, body);
      spec = { type, payload: s.payload, items: s.items, workers: s.workers, maxAttempts: s.maxAttempts || 1, idempotencyKey: s.idempotencyKey };
    } else {
      if (body.items !== undefined && !Array.isArray(body.items)) throw badRequest('items 必须是数组');
      spec = {
        type, payload: body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload) ? body.payload : {},
        items: body.items || [], workers: body.workers, maxAttempts: body.maxAttempts, idempotencyKey: body.idempotencyKey || null,
      };
    }
    const job = jobs.createJob(spec);
    if (!job.deduped) jobs.enqueue(job.id);
    const full = jobs.getJob(job.id, { withItems: true });
    return sendOk(res, ctx, { job: full, deduped: Boolean(job.deduped) }, {
      status: job.deduped ? 200 : 202,
      headers: job.deduped ? {} : { Location: `/api/jobs/${encodeURIComponent(job.id)}` },
    });
  }

  if (pathname === '/api/jobs/cleanup') {
    const r = jobs.cleanupJobs({
      before: body.before || null, olderThanDays: body.olderThanDays ?? 7,
      statuses: body.statuses, keepLatest: body.keepLatest || 0,
    });
    return sendOk(res, ctx, r);
  }

  const mJobCancel = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
  if (mJobCancel) {
    const id = decodeURIComponent(mJobCancel[1]);
    const job = jobs.getJob(id);
    if (!job) throw new ApiError(404, 'JOB_NOT_FOUND', '任务不存在');
    const r = jobs.cancelJob(id);
    return sendOk(res, ctx, {
      job: jobs.getJob(id, { withItems: true }),
      changed: Boolean(r && r.changed),
      stopping: Boolean(r && r.stopping),
    });
  }

  const mJobRetry = pathname.match(/^\/api\/jobs\/([^/]+)\/retry$/);
  if (mJobRetry) {
    const id = decodeURIComponent(mJobRetry[1]);
    const job0 = jobs.getJob(id);
    if (!job0) throw new ApiError(404, 'JOB_NOT_FOUND', '任务不存在');
    ensureJobsAvailable(app);
    if (jobs.hasActiveJob([job0.type]) && !['failed', 'cancelled'].includes(job0.status)) {
      throw conflict('任务进行中，无法重试', 'JOB_ACTIVE');
    }
    if (job0.type === 'validate' || job0.type === 'apply_merge') jobConflictIfActive(jobs, app);
    const retried = jobs.retryJob(id);
    return sendOk(res, ctx, { job: jobs.getJob(retried.id, { withItems: true }) });
  }

  // ---- Backup API ----
  if (pathname === '/api/backup') {
    const meta = store.createBackup({
      reason: body.reason || 'manual', triggerOp: body.triggerOp || 'api-manual',
      keep: body.keep, maxAgeDays: body.maxAgeDays ?? 0, prune: body.prune !== false,
    });
    return sendOk(res, ctx, { backup: meta });
  }

  if (pathname === '/api/backup/periodic') {
    const r = store.createPeriodicBackup({
      intervalHours: body.intervalHours ?? 24, reason: body.reason || 'periodic',
      triggerOp: body.triggerOp || 'periodic-api', keep: body.keep ?? null, maxAgeDays: body.maxAgeDays ?? 0,
    });
    return sendOk(res, ctx, r);
  }

  if (pathname === '/api/backup/verify') {
    const target = body.filename || body.file;
    if (!target) throw badRequest('缺少 filename');
    const r = store.verifyBackup(target);
    return sendOk(res, ctx, r);
  }

  if (pathname === '/api/backup/prune') {
    const r = store.pruneBackups({
      keep: body.keep ?? store.opts.backupKeep, maxAgeDays: body.maxAgeDays ?? 0,
      protectedFiles: body.protectedFiles || [],
    });
    return sendOk(res, ctx, { ...r, backups: store.listBackups() });
  }

  if (pathname === '/api/backup/restore') {
    if (jobs.hasActiveJob() || app.singleValidating) throw conflict('存在进行中的任务，无法恢复数据库；请先取消/等待任务', 'JOB_ACTIVE');
    if (!body.filename && !body.file) throw badRequest('缺少 filename');
    const r = store.restoreFromBackup(body.filename || body.file, { confirm: body.confirm === true });
    return sendOk(res, ctx, r, { meta: { schema_version: r.schema_version } });
  }

  throw notFound('接口不存在');
}

function createServer(store = new LibraryStore(), opts = {}) {
  const app = createApp(store, opts);
  const server = http.createServer((req, res) => {
    const requestId = requestIdOf(req);
    const startedAt = Date.now();
    const ctx = { requestId, method: req.method, path: req.url ? req.url.split('?')[0] : '/', startedAt };
    res.setHeader('X-Request-Id', requestId);
    const finishLog = (errMsg) => {
      if (res.writableEnded && !finishLog.logged) {
        finishLog.logged = true;
        const line = `[web] ${ctx.method} ${ctx.path} ${res.statusCode} ${Date.now() - startedAt}ms request_id=${requestId}${errMsg ? ' error=' + errMsg : ''}`;
        try { if (app.logger) app.logger(line); } catch (_) {}
      }
    };
    const origEnd = res.end.bind(res);
    res.end = function patchedEnd(...args) {
      const out = origEnd(...args);
      finishLog(null);
      return out;
    };
    (async () => {
      try {
        await dispatch(req, res, app, ctx);
      } catch (e) {
        const norm = normalizeError(e);
        if (norm.status >= 500) {
          try { app.logger(`[web] internal error request_id=${requestId}: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`); } catch (_) {}
        }
        if (!res.headersSent) sendFail(res, ctx, norm.status, norm.code, norm.message, norm.details);
        else { try { res.end(); } catch (_) {} }
      }
    })();
  });
  server.app = app;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8765);
  const store = new LibraryStore();
  // 启动时幂等回填：把早期校验失败的记录也补上「未通过:<失败类型>」分组标签
  try {
    const fixed = store.backfillFailGroups(failGroupLabel);
    if (fixed) console.log(`已回填 ${fixed} 条历史失败记录的分组标签（未通过:<失败类型>）`);
  } catch (e) { console.warn('回填失败分组标签跳过：' + e.message); }
  const server = createServer(store);
  server.listen(port, '127.0.0.1', () => {
    console.log(`单条书源傻瓜工具已启动：http://127.0.0.1:${port}`);
    console.log('提示：仅监听本机 127.0.0.1；请勿输入个人 Cookie / 登录态 / GitHub PAT');
    if (server.app.degraded) {
      console.error(`[web] 警告：服务以降级状态启动（${server.app.degradedReasons.join(',')}）：${server.app.recoveryError || '未知错误'}；新任务提交将被拒绝（503 SERVICE_DEGRADED）`);
    } else {
      const recovered = server.app.jobs.hasActiveJob() ? '检测到未完成任务，已自动恢复排队' : null;
      if (recovered) console.log(recovered);
    }
  });
}

module.exports = { createServer, createApp, ApiError, makeLogMd, failGroupLabel, briefItem, createManualSessionStore, MANUAL_SESSION_TTL_MS, memoCacheSize };
