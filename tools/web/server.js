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
const { checkSource, validateS0, redactUrl } = require('../mvp/src/check');
const { buildPrompt, assertNoPlaintextSecrets } = require('../mvp/src/prompt');

const WEB_DIR = __dirname;
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(WEB_DIR, 'public');
const EVIDENCE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'client_evidence.py');
const EVIDENCE_STORE = process.env.EVIDENCE_STORE || path.join(REPO_ROOT, 'data', 'client-verifications.json');
const MAX_BODY_BYTES = 2 * 1024 * 1024;

let validating = false;
let evidenceBusy = false;

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  try { assertNoPlaintextSecrets(body); } catch (e) {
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

function makeLogMd(source, result, notes = []) {
  const sm = result.stage_matrix || {};
  return [
    '# 单条书源校验日志',
    '',
    `- 书源：${source.bookSourceName || '<未命名>'} | ${redactUrl(source.bookSourceUrl || '')}`,
    `- 时间：${result.checked_at} ｜ 耗时：${result.duration_ms}ms`,
    `- 结论：${result.verdict} / ${result.disposition} ｜ all_four_pass=${result.all_four_pass}`,
    `- 酷阅诊断分组：${(result.kuyue_groups || []).join('、') || '无'}（仅诊断，不自动禁用）`,
    notes.length ? `- 网页提取说明：${notes.join('；')}` : '',
    '',
    '## 逐环节日志',
    ...(result.log || []).map((x) => `- [${x.at}] ${x.phase}: ${x.message}`),
    '',
    '## 五列矩阵',
    '| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |',
    '|---|---|---|---:|---|',
    ...['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
      const c = sm[k] || {};
      return `| ${k} | ${c.status || '-'} | ${c.error_kind || '-'} | ${c.latency_ms || 0} | ${c.reason || '-'} |`;
    }),
  ].filter((x) => x !== '').join('\n') + '\n';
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

function serveStatic(res, name) {
  const allowed = new Set(['index.html', 'app.js', 'style.css']);
  if (!allowed.has(name)) return sendJson(res, 404, { code: 404, message: 'Not found' });
  const file = path.join(PUBLIC_DIR, name);
  const mime = name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { code: 404, message: 'Not found' });
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = url.pathname;
  if (req.method === 'GET') {
    if (pathname === '/' || pathname === '/index.html') return serveStatic(res, 'index.html');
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
          : await checkSource(source, { timeoutMs: Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 10000)) });
        result.source_url = source.source_url || source.bookSourceUrl;
        const notes = Array.isArray(body.extractNotes) ? body.extractNotes : [];
        const prompt = buildPrompt({ source, result, extractNotes: notes, scope: body.scope === 'rules_only' ? 'rules_only' : 'full', goal: String(body.goal || '') });
        const logMd = makeLogMd(source, result, notes);
        assertNoPlaintextSecrets(logMd);
        return sendJson(res, 200, { code: 0, source, result, logMd, prompt, s0 });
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

    return sendJson(res, 404, { code: 404, message: 'Not found' });
  } catch (e) {
    const status = e.status || (e instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error('[web] internal error:', e.message);
    return sendJson(res, status, { code: status, message: status === 500 ? '内部处理异常，未禁用任何书源' : e.message });
  }
}

function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch((e) => sendJson(res, 500, { code: 500, message: e.message }));
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8765);
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`单条书源傻瓜工具已启动：http://127.0.0.1:${port}`);
    console.log('提示：仅监听本机 127.0.0.1；请勿输入个人 Cookie / 登录态 / GitHub PAT');
  });
}

module.exports = { createServer, makeLogMd };
