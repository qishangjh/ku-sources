#!/usr/bin/env node
'use strict';
/**
 * 单条书源傻瓜工具 Web 服务（零额外依赖，仅绑定 127.0.0.1）。
 * 将 tools/mvp 的「网页提取 → 校验 → 逐环节日志 → AI prompt」接入 3 步向导 UI，
 * 并接入 scripts/client_evidence.py 的客户端实测证据登记。
 *
 * 安全边界：无 CORS、单条任务锁、2MB 请求上限、脱敏 fail-closed、
 * 不持久化 Cookie/Token，证据库写入由 Python 侧再次 fail-closed 校验。
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { extractFromInput } = require('../mvp/src/extract');
const { checkSource, validateS0, failedStages, STAGE_LABELS } = require('../mvp/src/check');
const { buildPrompt, assertNoPlaintextSecrets, redactDeep } = require('../mvp/src/prompt');
const { makeLogMd } = require('../mvp/src/log');
const { LibraryStore } = require('../db/store');
const { mapWithConcurrency } = require('../db/pool');
const { detectDuplicates, findSimilar } = require('../db/dedupe');
const { buildMergePrompt } = require('../db/merge-prompt');

const WEB_DIR = __dirname;
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(WEB_DIR, 'public');
const EVIDENCE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'client_evidence.py');
const EVIDENCE_STORE = process.env.EVIDENCE_STORE || path.join(REPO_ROOT, 'data', 'client-verifications.json');
const MAX_BODY_BYTES = 2 * 1024 * 1024;

let validating = false;
let activeValidateAbort = null;
let validateProgress = null; // 批量校验实时进度（供 GET /api/library/validate/status 轮询）
let evidenceBusy = false;

function sendJson(res, code, data, { allowRuleTokens = false } = {}) {
  const body = JSON.stringify(data);
  try { assertNoPlaintextSecrets(body, { allowRuleTokens }); } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ code: 500, message: e.message }));
    return;
  }
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('请求体超过 2MB 上限'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const doc = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw Object.assign(new Error('请求体必须是 JSON 对象'), { status: 400 });
  return doc;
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
  'index.html', 'style.css',
  'js/utils.js', 'js/state.js', 'js/bridge.js', 'js/library.js', 'js/groups.js',
  'js/dedupe.js', 'js/detail.js', 'js/similar.js', 'js/formSchema.js', 'js/editor.js', 'js/main.js',
]);

function serveStatic(res, name) {
  if (!STATIC_FILES.has(name)) return sendJson(res, 404, { code: 404, message: 'Not found' });
  const file = path.join(PUBLIC_DIR, name);
  const mime = name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { code: 404, message: 'Not found' });
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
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

function briefItem(row) {
  const successful = row.last_validated_at_ms !== null && row.disposition === 'ENABLE' && row.verdict === 'valid';
  const errorKind = row.result?.error_kind || (row.verdict === 'stale' ? 'RULES_CHANGED' : null);
  const errorType = successful ? null
    : (row.verdict === 'stale' ? 'RULES_CHANGED'
      : (!row.last_checked_at ? 'UNVALIDATED' : (errorKind || row.verdict || 'UNKNOWN')));
  // 部分链路失败（PARTIAL_CHAIN）时给出具体是哪条链路（搜索/发现/详情/目录/正文）
  const failStages = errorType === 'PARTIAL_CHAIN' ? failedStageNames(row.result || {}) : [];
  const baseLabel = successful ? '—'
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

async function validateLibraryRow(store, row, timeoutMs, signal = null, preserveSuccess = true, scriptProbe = false) {
  const s0 = validateS0(row.source);
  const result = s0.length
    ? { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
        stage_matrix: {}, all_four_pass: false, kuyue_groups: [], steps: [],
        log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }],
        evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0 }
    : await checkSource(row.source, { timeoutMs, signal, scriptProbe });
  const notes = row.notes ? [row.notes] : [];
  const logMd = makeLogMd(row.source, result, notes);
  const promptMd = buildPrompt({ source: row.source, result, extractNotes: notes });
  return briefItem(store.recordValidation(row.id, result, { logMd, promptMd, failGroup: failGroupLabel(result), preserveSuccess }));
}

async function handle(req, res, store) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = url.pathname;
  if (req.method === 'GET') {
    if (pathname === '/' || pathname === '/index.html') return serveStatic(res, 'index.html');
    if (pathname === '/api/library' || pathname === '/api/library/stats') {
      const days = [3, 7, 30].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 3;
      const scope = url.searchParams.get('scope') || 'all';
      const search = url.searchParams.get('search') || '';
      const sort = url.searchParams.get('sort') || 'manual';
      if (pathname.endsWith('/stats')) return sendJson(res, 200, { code: 0, stats: store.stats(days) });
      return sendJson(res, 200, { code: 0, items: store.list({ scope, days, search, sort }).map(briefItem), stats: store.stats(days), groups: store.groupStats() });
    }
    if (pathname === '/api/library/groups') {
      return sendJson(res, 200, { code: 0, groups: store.groupStats() });
    }
    if (pathname === '/api/library/validate/status') {
      return sendJson(res, 200, { code: 0, progress: validateProgress || { running: false, total: 0, completed: 0, successful: 0, failed: 0, stopped: false } });
    }
    const m = pathname.match(/^\/api\/library\/(\d+)$/);
    if (m) {
      const item = store.get(Number(m[1]));
      // 本机源库单条读取需保真返回规则字段（可能含站点公开 API 的 token= 模板代码）
      return item ? sendJson(res, 200, { code: 0, item }, { allowRuleTokens: true }) : sendJson(res, 404, { code: 404, message: '记录不存在' });
    }
    if (pathname.startsWith('/') && !pathname.includes('..')) return serveStatic(res, pathname.slice(1));
    return sendJson(res, 404, { code: 404, message: 'Not found' });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { code: 405, message: 'Method not allowed' });

  let body;
  try { body = await readJson(req); } catch (e) {
    return sendJson(res, e.status || 400, { code: e.status || 400, message: e.message });
  }

  try {
    if (pathname === '/api/extract') {
      const mode = String(body.mode || 'url');
      let source;
      let notes = [];
      let extra = {};
      if (mode === 'source') {
        const parsed = typeof body.source === 'string' ? JSON.parse(body.source) : body.source;
        if (!parsed) throw Object.assign(new Error('请粘贴单条书源 JSON'), { status: 400 });
        if (Array.isArray(parsed)) {
          if (parsed.length !== 1) throw Object.assign(new Error(`一次只支持单条书源，收到 ${parsed.length} 条，请拆分后逐条提交`), { status: 400 });
          source = parsed[0];
        } else source = parsed;
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw Object.assign(new Error('书源必须是 JSON 对象'), { status: 400 });
      } else if (mode === 'url' || mode === 'html') {
        const info = await extractFromInput({ url: body.url, html: body.html, useTemplate: body.useTemplate !== false });
        source = info.draft;
        notes = info.notes;
        extra = { charset: info.charset, title: info.title, sourceUrl: info.sourceUrl, jsonApi: info.jsonApi, formMethod: info.formMethod, template: info.template || 'generic' };
      } else {
        throw Object.assign(new Error('mode 仅支持 url / html / source'), { status: 400 });
      }
      return sendJson(res, 200, { code: 0, source, notes, s0: validateS0(source), ...extra });
    }

    if (pathname === '/api/validate') {
      if (validating) return sendJson(res, 409, { code: 409, message: '已有单条校验任务进行中，请稍候' });
      const source = body.source;
      if (!source || typeof source !== 'object' || Array.isArray(source)) {
        return sendJson(res, 400, { code: 400, message: 'source 必须是单条书源对象' });
      }
      validating = true;
      try {
        const s0 = validateS0(source);
        const result = s0.length
          ? { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
              stage_matrix: {}, all_four_pass: false, kuyue_groups: [], kuyue_invalid_group_names: [],
              sandbox_events: [], steps: [], log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }],
              evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0 }
          : await checkSource(source, {
              timeoutMs: Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000)),
              scriptProbe: body.scriptProbe === true,
            });
        result.source_url = source.source_url || source.bookSourceUrl;
        const notes = Array.isArray(body.extractNotes) ? body.extractNotes : [];
        const prompt = buildPrompt({ source, result, extractNotes: notes, scope: body.scope === 'rules_only' ? 'rules_only' : 'full', goal: String(body.goal || '') });
        const logMd = makeLogMd(source, result, notes);
        assertNoPlaintextSecrets(logMd);
        // 从源库点进编辑页时（带 libraryId）：把修改写回源库并记录本次校验结果（失败原因自动计入分组）
        let library = null;
        const libId = Number(body.libraryId);
        if (Number.isInteger(libId) && libId > 0 && store.get(libId)) {
          try { store.updateSource(libId, source); } catch (e) { /* 身份冲突等保存失败不阻断校验 */ }
          const saved = store.recordValidation(libId, result, { logMd, promptMd: prompt, failGroup: failGroupLabel(result) });
          library = saved ? briefItem(saved) : null;
        }
        return sendJson(res, 200, { code: 0, source, result, logMd, prompt, s0, library });
      } finally { validating = false; }
    }

    if (pathname === '/api/prompt') {
      const { source, result, extractNotes = [], scope, goal } = body;
      if (!source || !result) return sendJson(res, 400, { code: 400, message: '缺少 source 或 result' });
      const prompt = buildPrompt({ source, result, extractNotes, scope: scope === 'rules_only' ? 'rules_only' : 'full', goal: String(goal || '') });
      return sendJson(res, 200, { code: 0, prompt });
    }

    if (pathname === '/api/evidence') {
      if (evidenceBusy) return sendJson(res, 409, { code: 409, message: '证据登记进行中，请稍候' });
      if (!body.source || typeof body.source !== 'object') return sendJson(res, 400, { code: 400, message: '缺少单条书源 source' });
      if (!['pass', 'fail'].includes(String(body.result || ''))) return sendJson(res, 400, { code: 400, message: 'result 仅支持 pass 或 fail' });
      evidenceBusy = true;
      const tmp = path.join(os.tmpdir(), `booksource-evidence-${process.pid}-${Date.now()}.json`);
      try {
        fs.writeFileSync(tmp, JSON.stringify({ ...body, source: body.source }), 'utf-8');
        const out = await runEvidenceCli(['record', '--payload', tmp, '--store', EVIDENCE_STORE]);
        if (out.code !== 0) return sendJson(res, 400, { code: 400, message: (out.stderr || out.stdout || '证据登记失败').trim() });
        return sendJson(res, 200, { code: 0, data: JSON.parse(out.stdout) });
      } finally {
        evidenceBusy = false;
        try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
      }
    }

    if (pathname === '/api/evidence/status') {
      const out = await runEvidenceCli(['status', '--store', EVIDENCE_STORE]);
      return sendJson(res, out.code === 0 ? 200 : 400, { code: out.code === 0 ? 0 : 400, data: out.code === 0 ? JSON.parse(out.stdout) : null, message: out.stderr.trim() });
    }

    // ---- 抓取源库（默认只存不导出） ----
    if (pathname === '/api/library/import') {
      const mode = String(body.mode || 'url');
      let source, notes = [], template = '', origin = 'web';
      if (mode === 'source') {
        const parsed = typeof body.source === 'string' ? JSON.parse(body.source) : body.source;
        if (Array.isArray(parsed)) {
          if (parsed.length !== 1) throw Object.assign(new Error(`一次只支持单条书源，收到 ${parsed.length} 条`), { status: 400 });
          source = parsed[0];
        } else source = parsed;
        if (!source || typeof source !== 'object') throw Object.assign(new Error('书源必须是 JSON 对象'), { status: 400 });
        origin = 'upload';
      } else if (mode === 'url' || mode === 'html') {
        const info = await extractFromInput({ url: body.url, html: body.html, useTemplate: body.useTemplate !== false });
        source = info.draft;
        notes = info.notes || [];
        template = info.template || 'generic';
        origin = mode;
      } else {
        throw Object.assign(new Error('mode 仅支持 url / html / source'), { status: 400 });
      }
      const saved = store.upsert({ source, origin, notes, template });
      return sendJson(res, 200, { code: 0, item: briefItem(saved), stats: store.stats() });
    }

    if (pathname === '/api/library/validate') {
      if (validating) return sendJson(res, 409, { code: 409, message: '已有校验任务进行中，请稍候' });
      const scope = String(body.scope || 'all');
      const days = [3, 7, 30].includes(Number(body.days)) ? Number(body.days) : 3;
      const rows = scope === 'due' ? store.selectDue(days)
        : scope === 'selected' ? store.selectByIds(body.ids || [])
          : store.list();
      validating = true;
      activeValidateAbort = new AbortController();
      const signal = activeValidateAbort.signal;
      const progress = {
        running: true, scope, total: rows.length, completed: 0, successful: 0, failed: 0,
        stopped: false, started_at: new Date().toISOString(), finished_at: null,
        workers: Math.max(1, Math.min(8, Number(body.workers) || 4)),
        active: [], last_item: null, recent: [],
      };
      validateProgress = progress;
      const markDone = (row, ok, extra = {}) => {
        progress.completed += 1;
        if (ok) progress.successful += 1; else progress.failed += 1;
        progress.active = progress.active.filter((x) => x !== row.name);
        progress.last_item = { id: row.id, name: row.name, ok, error_label: extra.error_label || null, error: extra.error || null };
        if (extra.brief) {
          progress.recent.push(extra.brief);
          if (progress.recent.length > 80) progress.recent.splice(0, progress.recent.length - 80);
        }
      };
      try {
        const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000));
        const workers = progress.workers;
        const scriptProbe = body.scriptProbe === true;
        const results = await mapWithConcurrency(rows, workers, async (row) => {
          if (signal.aborted) return null;
          progress.active.push(row.name);
          try {
            const r = await validateLibraryRow(store, row, timeoutMs, signal, true, scriptProbe);
            const ok = r.disposition === 'ENABLE' && r.verdict === 'valid';
            markDone(row, ok, { error_label: ok ? null : (r.error_label || r.verdict || null), brief: r });
            return r;
          } catch (e) {
            if (signal.aborted) return null;
            const msg = String(e.message || e).slice(0, 160);
            markDone(row, false, { error: msg });
            return { id: row.id, name: row.name, error: msg };
          }
        }, signal);
        return sendJson(res, 200, { code: 0, scope, total: rows.length, workers,
          stopped: signal.aborted, completed: results.length,
          successful: results.filter((r) => r.disposition === 'ENABLE' && r.verdict === 'valid').length,
          results, stats: store.stats(days) });
      } finally {
        progress.running = false;
        progress.stopped = signal.aborted;
        progress.finished_at = new Date().toISOString();
        progress.active = [];
        validating = false; activeValidateAbort = null;
      }
    }

    if (pathname === '/api/library/validate/stop') {
      if (!validating || !activeValidateAbort) return sendJson(res, 200, { code: 0, stopped: false, message: '当前没有进行中的校验' });
      if (validateProgress) validateProgress.stopped = true;
      activeValidateAbort.abort();
      return sendJson(res, 200, { code: 0, stopped: true, message: '已请求停止，正在中断在途请求并保留已完成结果' });
    }

    if (pathname === '/api/library/dedupe') {
      const threshold = Math.max(0.5, Math.min(1, Number(body.threshold) || 0.86));
      const includePreserved = body.include_preserved === true;
      const result = detectDuplicates(store.list().map((row) => ({ ...briefItem(row), source: row.source })), { threshold });
      const groups = includePreserved ? result.groups : result.groups.filter((g) => !g.preserved_collision);
      return sendJson(res, 200, { code: 0, threshold, include_preserved: includePreserved, groups,
        summary: { total_groups: groups.length,
          recommended_delete_count: groups.reduce((s, g) => s + g.recommended_delete_ids.length, 0),
          preserved_collision_hidden: result.groups.length - groups.length } });
    }

    if (pathname === '/api/library/group') {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return sendJson(res, 400, { code: 400, message: '缺少合法的 id' });
      const item = store.updateGroup(id, body.group);
      return sendJson(res, 200, { code: 0, item: briefItem(item), groups: store.groupStats() });
    }

    // 分组管理：新建 / 重命名 / 删除（可迁移到目标分组）/ 调整分组顺序
    if (pathname === '/api/library/groups') {
      const action = String(body.action || '');
      let result;
      if (action === 'create') result = store.createGroup(body.name);
      else if (action === 'rename') result = store.renameGroup(body.from, body.to);
      else if (action === 'delete') result = store.deleteGroup(body.name, body.move_to);
      else if (action === 'reorder') result = store.reorderGroups(body.ordered_names || []);
      else return sendJson(res, 400, { code: 400, message: 'action 仅支持 create / rename / delete / reorder' });
      return sendJson(res, 200, { code: 0, ...result, groups: store.groupStats() });
    }

    // 批量给选中书源设置 / 追加 / 移除用户分组（自动标签原样保留）
    if (pathname === '/api/library/group/batch') {
      const rep = store.batchGroup({ ids: body.ids, action: body.action, group: body.group });
      return sendJson(res, 200, { code: 0, ...rep, groups: store.groupStats() });
    }

    // 手工管理书源顺序：ordered_ids 为新顺序，仅重排这些 id 在全局序列中的相对位置
    if (pathname === '/api/library/reorder') {
      const rep = store.reorder(body.ordered_ids || []);
      return sendJson(res, 200, { code: 0, ...rep, items: store.list().map(briefItem) });
    }

    // 编辑页「保存到源库」：按 id 写回修改后的完整书源
    if (pathname === '/api/library/update') {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return sendJson(res, 400, { code: 400, message: '缺少合法的 id' });
      if (!body.source || typeof body.source !== 'object' || Array.isArray(body.source)) {
        return sendJson(res, 400, { code: 400, message: 'source 必须是单条书源对象' });
      }
      const saved = store.updateSource(id, body.source);
      return sendJson(res, 200, { code: 0, item: briefItem(saved), rules_changed: saved.rules_changed, stats: store.stats() });
    }

    // 源库中与当前输入 / 正在编辑书源相似的书源（并排对比）
    if (pathname === '/api/library/similar') {
      const threshold = Math.max(0.4, Math.min(1, Number(body.threshold) || 0.6));
      const excludeId = Number(body.exclude_id) || 0;
      let input = null;
      if (body.source && typeof body.source === 'object' && !Array.isArray(body.source)) {
        input = {
          name: body.source.bookSourceName, url: body.source.bookSourceUrl,
          type: body.source.bookSourceType, source: body.source,
        };
      } else if (body.url) {
        input = { name: body.name || '', url: String(body.url), type: body.type };
      }
      if (!input || !input.url) return sendJson(res, 400, { code: 400, message: '缺少 source 或 url' });
      const rows = store.list().filter((r) => r.id !== excludeId);
      const matches = findSimilar(input, rows.map((row) => ({ ...briefItem(row), source: row.source })), { threshold });
      return sendJson(res, 200, {
        code: 0, total: matches.length, threshold,
        items: matches.map(({ item, reasons, score }) => ({
          id: item.id, name: item.name, url: item.url, type: item.type, type_label: item.type_label,
          group_name: item.group_name, successful: item.successful, last_validated_at: item.last_validated_at,
          verdict: item.verdict, disposition: item.disposition, error_label: item.error_label,
          origin: item.origin, template: item.template, reasons, score,
          rules: ruleSummary(item.source),
        })),
      });
    }

    // 给 Agent 的「重复书源合并」prompt：groups = [{ ids: [..], reasons?: [..], source?: 草稿 }]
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
      if (!groups.length) return sendJson(res, 400, { code: 400, message: '缺少要合并的书源 ids 或 source' });
      const prompt = buildMergePrompt(groups, { goal: String(body.goal || '') });
      return sendJson(res, 200, {
        code: 0, prompt, group_count: groups.length,
        source_count: groups.reduce((s, g) => s + g.rows.length + (g.draft ? 1 : 0), 0),
      });
    }

    // 合并工作流收口：用 Agent 返回的合并书源替换整组重复书源，并自动校验一次。
    // groups = [{ ids: [旧书源 id...], source: 合并后的单条书源 }]；也接受单组简写 { ids, source }。
    if (pathname === '/api/library/apply-merge') {
      if (validating) return sendJson(res, 409, { code: 409, message: '已有校验任务进行中，请稍候' });
      const rawGroups = Array.isArray(body.groups) ? body.groups
        : (body.source ? [{ ids: body.ids, source: body.source }] : []);
      if (!rawGroups.length) return sendJson(res, 400, { code: 400, message: '缺少 groups（每项含 ids 与合并后的 source）' });
      // 先整体校验所有合并书源的契约，全部通过后才改动源库，避免「旧源删了、新源不可用」
      const groups = [];
      for (let i = 0; i < rawGroups.length; i++) {
        const g = rawGroups[i] || {};
        let source = g.source;
        if (typeof source === 'string') { try { source = JSON.parse(source); } catch (_) { source = null; } }
        if (Array.isArray(source)) source = source[0];
        if (!source || typeof source !== 'object' || Array.isArray(source)) {
          return sendJson(res, 400, { code: 400, message: `第 ${i + 1} 组的合并书源不是合法的 JSON 对象` });
        }
        const s0 = validateS0(source);
        if (s0.length) {
          return sendJson(res, 400, { code: 400, message: `第 ${i + 1} 组合并书源契约校验未通过：${s0.join('；')}，源库未改动`, s0 });
        }
        const ids = (Array.isArray(g.ids) ? g.ids : []).map(Number).filter(Number.isInteger);
        groups.push({ ids, source });
      }
      const doValidate = body.validate !== false;
      const timeoutMs = Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 15000));
      validating = true;
      activeValidateAbort = new AbortController();
      const signal = activeValidateAbort.signal;
      try {
        const applied = [];
        for (let i = 0; i < groups.length; i++) {
          const g = groups[i];
          const rep = store.replaceGroupWithMerged({ ids: g.ids, source: g.source, origin: 'merge' });
          const row = store.get(rep.item.id);
          let library = briefItem(row);
          let validated = false;
          if (doValidate && !signal.aborted) {
            library = await validateLibraryRow(store, row, timeoutMs, signal, rep.baseline_protected);
            validated = true;
          }
          const fresh = store.get(rep.item.id);
          applied.push({
            group_index: i,
            replaced_ids: rep.replaced_ids,
            deleted_ids: rep.deleted_ids,
            kept_id: rep.kept_id,
            baseline_protected: rep.baseline_protected,
            validated,
            item: library,
            library: briefItem(fresh),
            log_md: fresh.log_md || '',
            prompt_md: fresh.prompt_md || '',
          });
        }
        return sendJson(res, 200, { code: 0, applied, stats: store.stats() });
      } finally { validating = false; activeValidateAbort = null; }
    }

    if (pathname === '/api/library/export') {
      const scope = String(body.scope || 'selected');
      const items = scope === 'successful' ? store.selectSuccessful() : store.selectByIds(body.ids || []);
      const exported = store.exportJson(items);
      return sendJson(res, 200, { code: 0, scope, count: exported.length, items: exported });
    }

    if (pathname === '/api/library/delete') {
      const ids = (body.ids || []).map(Number).filter(Number.isInteger);
      // 已确定成功的书源不得被删除（与校验/合并保护口径一致）
      const protectedIds = ids.filter((id) => {
        const row = store.get(id);
        return row && row.last_validated_at_ms !== null && row.last_validated_at_ms !== undefined;
      });
      const deletable = ids.filter((id) => !protectedIds.includes(id));
      const deleted = store.delete(deletable);
      return sendJson(res, 200, { code: 0, deleted, protected_ids: protectedIds, stats: store.stats() });
    }

    return sendJson(res, 404, { code: 404, message: 'Not found' });
  } catch (e) {
    const status = e.status || (e instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error('[web] internal error:', e.message);
    return sendJson(res, status, { code: status, message: status === 500 ? '内部处理异常，未禁用任何书源' : e.message });
  }
}

function createServer(store = new LibraryStore()) {
  return http.createServer((req, res) => {
    handle(req, res, store).catch((e) => sendJson(res, 500, { code: 500, message: e.message }));
  });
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
  });
}

module.exports = { createServer, makeLogMd, failGroupLabel, briefItem };
