'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
/**
 * 酷阅 (CalibreMD3 BookSourceCheckRepository) aligned single-source checker.
 * Dual branch (search / discovery) x checkBook (info / toc / content),
 * first-result early stop, volume filtering, first 2 chapters, nextUrl,
 * 10 diagnostic groups, full step-by-step evidence log.
 */
const { httpGet, httpRequest, isBrowserChallenge } = require('./fetch');
const { evaluateRule, selectElements, loadDoc, fillTemplate, isScriptRule, extractJs, extractInlineJs, splitPutRule, parsePutMap, resolveGetVars } = require('./rules');
const {
  parseSearchUrl: parseSearchTemplate,
  parseExploreUrls: parseExploreTemplate,
  expandPageBrackets,
  validateRequestUrl,
  safeUrlField,
} = require('./templateParser');
const { runJsAsync } = require('./jsSandbox');

/** 统一收集脚本隔离元数据，供 checkSource 返回（AsyncLocalStorage 保障并发请求互不污染）。 */
const isolationStore = new AsyncLocalStorage();
function recordIsolation(js) {
  const state = isolationStore.getStore();
  if (!state || !js || !js.isolation) return js;
  const iso = js.isolation;
  const prev = state.isolation || { isolated: true, degraded: false, reasons: [] };
  state.isolation = {
    isolated: prev.isolated && iso.isolated !== false,
    degraded: prev.degraded || iso.degraded === true,
    reasons: [...new Set([...prev.reasons, ...(iso.reasons || [])])],
  };
  return js;
}
async function runRuleJs(code, ctx) { return recordIsolation(await runJsAsync(code, ctx)); }
const { looksLikeJsonPathRule, evalSimpleJsonPath } = require('./jsonPath');

/** 全局 source.header 中被禁止覆盖的底层/走私危险头（其余合法头名按 Legado 语义透传）。
 *  DNS pinning、请求预算与跨源重定向剥离凭据等安全边界仍在 fetch.js 统一生效。 */
const SOURCE_HEADER_DENY = new Set([
  'host', 'content-length', 'connection', 'transfer-encoding', 'upgrade',
  'proxy-authorization', 'proxy-connection', 'keep-alive', 'te', 'trailer',
]);
function parseSourceHeader(raw) {
  if (!raw) return {};
  let obj = {};
  if (typeof raw === 'object' && !Array.isArray(raw)) obj = raw;
  else if (typeof raw === 'string') {
    const s = raw.trim();
    if (s.startsWith('{')) {
      try { obj = JSON.parse(s); } catch (_) { return {}; }
    } else {
      for (const line of s.split(/\r?\n/)) {
        const m = line.match(/^\s*([\w-]+)\s*:\s*(.+?)\s*$/);
        if (m) obj[m[1]] = m[2];
      }
    }
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const lk = String(k).toLowerCase();
    if (SOURCE_HEADER_DENY.has(lk) || !/^[a-z0-9-]{1,64}$/.test(lk)) continue;
    const val = String(v ?? '').trim();
    if (val && val.length <= 1024 && !/[\r\n\0]/.test(val)) out[k] = val;
  }
  return out;
}
function cookieOrigin(url) {
  try { return new URL(String(url)).origin; } catch (_) { return ''; }
}
/** 按同源合并 Set-Cookie 到本地内存 Cookie 罐（仅本次校验生命周期，不写库、不写日志）。 */
function mergeSetCookie(jar, url, setCookies) {
  const origin = cookieOrigin(url);
  if (!origin || !Array.isArray(setCookies) || !setCookies.length) return;
  const get = (k) => (jar instanceof Map ? jar.get(k) : jar[k]);
  const set = (k, v) => (jar instanceof Map ? jar.set(k, v) : (jar[k] = v));
  const del = (k) => (jar instanceof Map ? jar.delete(k) : delete jar[k]);
  const cur = new Map();
  for (const part of String(get(origin) || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) cur.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  for (const raw of setCookies) {
    const first = String(raw || '').split(';')[0];
    const i = first.indexOf('=');
    if (i <= 0) continue;
    const name = first.slice(0, i).trim();
    const expired = /max-age\s*=\s*0+|expires\s*=\s*thu,\s*01 jan 1970/i.test(String(raw));
    if (expired) cur.delete(name);
    else cur.set(name, first.slice(i + 1).trim());
  }
  const joined = [...cur].map(([k, v]) => `${k}=${v}`).join('; ');
  if (joined) set(origin, joined.slice(0, 2048));
  else del(origin);
}

/** 搜索探测词：首选「我的」（常见字，站点命中率高），无结果时按候选顺序复核，避免把「空搜索结果」误判为「规则失效」。 */
const PROBE_KEYS = ['我的', '小说', '三', 'a', 'abc123'];
/** 空结果页特征：搜索端点正常返回，但没有任何匹配书籍。 */
const EMPTY_RESULT_RE = /找不到您要搜索的内容|没有找到|未找到相关|暂无搜索结果|搜索结果为空|无搜索结果|没有相关结果|未查询到|没有找到符合条件|抱歉，没有找到|暂无数据|没有匹配|0\s*条结果|结果为空/i;
/** 探测词无匹配结果：空 JSON 响应、空 data 数组、或极短无列表 HTML。
 *  这类响应是「内容状态」，不是 ruleSearch.bookList 规则失效，应换词复核。 */
function looksLikeEmptySearch(resp) {
  if (!resp || !resp.ok) return false;
  const body = String(resp.body || '').trim();
  if (!body || EMPTY_RESULT_RE.test(body)) return true;
  // 反爬/风控拦截页不是「无结果」，交由 detectAntiCrawl 识别
  if (/WAF拦截页面|请求已中断|waf-attack|访问拦截|Just a moment|Access Denied|Attention Required|robot check/i.test(body)) return false;
  if (/^[\[{]/.test(body)) {
    let obj;
    try { obj = JSON.parse(body); } catch (_) { return body.length <= 64; }
    if (Array.isArray(obj)) return obj.length === 0;
    if (obj && typeof obj === 'object') {
      const vals = Object.values(obj);
      const arr = vals.find((v) => Array.isArray(v));
      if (arr) return arr.length === 0;
      if (vals.some((v) => v && typeof v === 'object')) return false;
      const scalars = vals.filter((v) => v !== null && typeof v !== 'object');
      return scalars.length <= 6 && !/(name|title|book|chapter|"url")/i.test(body);
    }
    return false;
  }
  if (body.length <= 512 && !/<(li|tr|article|dl|section|a\s)\b/i.test(body)) return true;
  return false;
}

const SECRET_RE = /(github_pat_[A-Za-z0-9_]{10,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/gi;
const SENSITIVE_QS = /(token|cookie|session|sign|auth|password|secret|apikey|api_key)/i;

function redact(text) {
  return String(text ?? '').replace(SECRET_RE, '[REDACTED]');
}
function redactUrl(url) {
  try {
    const u = new URL(url);
    for (const [k, v] of [...u.searchParams.entries()]) {
      if (SENSITIVE_QS.test(k)) u.searchParams.set(k, '[REDACTED]');
    }
    return redact(u.toString());
  } catch (_) { return redact(String(url)); }
}

function validateS0(s) {
  const errs = [];
  if (!s || typeof s !== 'object') return ['顶层不是对象'];
  if (!String(s.bookSourceName || '').trim()) errs.push('bookSourceName 缺失');
  const u = String(s.bookSourceUrl || '');
  if (!/^https?:\/\//i.test(u)) errs.push('bookSourceUrl 非法');
  if (!Number.isInteger(s.bookSourceType) || typeof s.bookSourceType === 'boolean') errs.push('bookSourceType 非整数');
  for (const [k, key] of [['ruleSearch', 'bookList'], ['ruleToc', 'chapterList'], ['ruleContent', 'content']]) {
    const r = s[k];
    if (!r || typeof r !== 'object' || !String(r[key] || '').trim()) errs.push(`缺少 ${k}.${key}`);
  }
  return errs;
}

const PARSER_HELPERS = { isScriptRule, extractJs, extractInlineJs };

function parseSearchUrl(expr, baseUrl, key = PROBE_KEYS[0]) {
  return parseSearchTemplate(expr, baseUrl, key, PARSER_HELPERS);
}
function parseExploreUrls(expr, baseUrl = '') {
  return parseExploreTemplate(expr, baseUrl, PARSER_HELPERS);
}


/** 从 JSON 请求响应中提取首条书（不执行脚本，纯离线 JSONPath）。 */
async function extractFirstBookFromJson(body, baseUrl, rule, branch, stepLog, jsCtx = {}) {
  const events = [];
  const probe = jsCtx.scriptProbe === true;
  let doc;
  try { doc = JSON.parse(String(body || '')); } catch (_) {
    stepLog.push({ field: `${branch}.bookList`, status: 'needs_client_test', errorKind: 'JS_RUNTIME_REQUIRED' });
    return { book: null, status: 'needs_client_test', errorKind: 'JS_RUNTIME_REQUIRED', events };
  }
  let listExpr = String((rule || {}).bookList || '').trim();
  const head = listExpr.split('||')[0];
  if (/<js>|@js:/i.test(head)) {
    if (!probe) {
      stepLog.push({ field: `${branch}.bookList`, status: 'needs_client_test', errorKind: 'JS_RUNTIME_REQUIRED' });
      return { book: null, status: 'needs_client_test', errorKind: 'JS_RUNTIME_REQUIRED', events };
    }
    const code = extractJs(head);
    if (code) {
      const js = await runRuleJs(code, { ...jsCtx, html: body, baseUrl, result: body, json: doc, outputHints: ['result', 'Json', 'json'] });
      events.push(...(js.events || []));
      if (!js.ok) {
        stepLog.push({ field: `${branch}.bookList`, status: 'needs_client_test', errorKind: js.errorKind });
        return { book: null, status: 'needs_client_test', errorKind: js.errorKind, events };
      }
      try { doc = JSON.parse(js.value); } catch (_) { /* 保留原响应 */ }
      listExpr = head.split(/<\/js>/i).pop().trim() || '$';
    }
  }
  const listRes = evalSimpleJsonPath(doc, listExpr);
  const arr = Array.isArray(listRes.value) ? listRes.value
    : (listRes.value && typeof listRes.value === 'object' ? [listRes.value] : []);
  if (!arr.length) {
    stepLog.push({ field: `${branch}.bookList`, status: 'failed', errorKind: 'CSS_TOKEN_MISS', hits: 0 });
    return { book: null, status: 'failed', errorKind: 'CSS_TOKEN_MISS', events };
  }
  const first = arr[0] && typeof arr[0] === 'object' ? arr[0] : { value: arr[0] };
  const getField = async (expr) => {
    const raw = String(expr || '').trim();
    if (!raw) return '';
    const put = splitPutRule(raw);
    if (put.putBody && jsCtx.vars) {
      for (const { key, rule } of parsePutMap(put.putBody)) {
        const r = evalSimpleJsonPath(first, String(rule || '').trim().replace(/^\./, '').startsWith('$') ? String(rule).trim() : `$.${String(rule || '').trim().replace(/^\./, '')}`);
        jsCtx.vars[key] = (r.ok && r.value !== undefined && r.value !== null)
          ? (typeof r.value === 'object' ? JSON.stringify(r.value) : String(r.value).trim()) : '';
      }
    }
    const s = resolveGetVars(put.main, jsCtx.vars);
    if (!s) return '';
    for (const part of s.split('||')) {
      if (/[<@]js:|<js>/i.test(part)) {
        if (!probe) return null; // 未开启脚本实测时交由客户端实测
        const code = extractJs(part);
        if (!code) return null;
        const prefix = part.split(/<js>|@js:/i)[0].trim();
        const prior = prefix ? evalSimpleJsonPath(first, prefix.startsWith('$') ? prefix : `$.${prefix.replace(/^\./, '')}`).value : '';
        const js = await runRuleJs(code, { ...jsCtx, html: body, baseUrl, result: prior === undefined ? '' : String(prior), json: first, outputHints: ['result'] });
        events.push(...(js.events || []));
        if (!js.ok) return null;
        return js.value.trim();
      }
      // 完整 URL/表单模板中内嵌 {{$.field}} 占位符，按首条书字段展开
      if (part.includes('{{')) {
        const filled = part.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, inner) => {
          const r = evalSimpleJsonPath(first, inner);
          return r.ok && r.value !== undefined && r.value !== null ? String(r.value) : '';
        });
        if (/^https?:\/\//i.test(filled) || filled.includes('?')) return filled;
      }
      const r = evalSimpleJsonPath(first, part.startsWith('$') ? part : `$.${part.replace(/^\./, '')}`);
      if (r.ok && r.value !== undefined && r.value !== null) return String(r.value).trim();
      if (first[part] !== undefined && first[part] !== null) return String(first[part]).trim();
    }
    return '';
  };
  const name = await getField(rule.name);
  const bookUrl = await getField(rule.bookUrl);
  const tocUrl = await getField(rule.tocUrl);
  if (name === null || bookUrl === null) {
    stepLog.push({ field: `${branch}.bookList`, status: 'needs_client_test', errorKind: 'JS_RUNTIME_REQUIRED' });
    return { book: null, status: 'needs_client_test', errorKind: 'JS_RUNTIME_REQUIRED', events };
  }
  if (!name && !bookUrl) {
    stepLog.push({ field: `${branch}.bookList`, status: 'failed', errorKind: 'BOOK_FIELDS_EMPTY', hits: arr.length });
    return { book: null, status: 'failed', errorKind: 'BOOK_FIELDS_EMPTY', events };
  }
  stepLog.push({ field: `${branch}.bookList`, status: 'passed', hits: arr.length, value: redact(name).slice(0, 120) });
  return { book: { name, bookUrl, tocUrl }, status: 'passed', errorKind: null, events };
}

/**
 * 反爬 / 风控拦截页识别（浏览器挑战页、WAF 拦截页、验证码页、429 限频等）。
 * 工具不求解任何验证挑战，只如实给出中文原因与人工验证入口，并按软失败处理（不自动禁用书源）。
 */
function detectAntiCrawl(resp, { isSearch = false } = {}) {
  if (!resp) return null;
  const status = Number(resp.status || 0);
  const body = String(resp.body || '');
  if (isBrowserChallenge(resp)) {
    return { kind: 'CF_CHALLENGE', reason: '站点启用浏览器人机验证（Cf-Mitigated: challenge），工具不求解挑战；请在浏览器完成验证后使用「人工验证后继续」传入会话 Cookie，或改用站点公开静态入口' };
  }
  if (status === 429) return { kind: 'RATE_LIMITED', reason: '站点限频（HTTP 429），已按礼貌退避重试；请降低校验频率后稍后再试' };
  // 搜索「无匹配结果」是内容状态，不是反爬拦截；按软失败处理，避免误判为站点失效
  if (isSearch && looksLikeEmptySearch(resp)) return { kind: 'EMPTY_SEARCH_RESULT', reason: '搜索词无匹配结果（站点返回空结果/空列表），不代表规则失效' };
  // 正常内容页里常内嵌隐藏的验证码弹层（如 <div id="popup-captcha" style="display:none">），
  // 不能仅凭关键词误判；只有「短页面 + 无正常内容容器 + 命中拦截/验证特征」才算反爬拦截页。
  const looksLikeContent = /biginfo|searchresult|hb-list-page|id="contentsource"|class="chapters|class="y-list__item"|article-content|book-title|<h1/i.test(body);
  const strongMarker = /WAF拦截页面|请求已中断|waf-attack|访问拦截|Just a moment|Access Denied|Attention Required|robot check/i;
  const weakMarker = /captcha|人机验证|安全验证|验证码/i;
  const visibleText = body.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const hiddenCaptchaOnly = weakMarker.test(body) && visibleText.length > 60 && !/(人机验证|安全验证|验证码|访问拦截)/.test(visibleText.slice(0, 200));
  if (body.length > 0 && body.length < 30000 && !looksLikeContent && !hiddenCaptchaOnly
      && (strongMarker.test(body) || (status !== 200 && weakMarker.test(body)))) {
    return { kind: 'ANTI_CRAWL_BLOCK', reason: `站点返回反爬/风控拦截页（HTTP ${status}），工具不求解验证挑战；请降低频率稍后重试，或改用站点公开的静态入口` };
  }
  if (status === 403) return { kind: 'HTTP_403', reason: '站点拒绝访问（HTTP 403），可能触发了反爬风控；已按礼貌退避重试，仍被拒绝时可在浏览器完成验证后使用「人工验证后继续」' };
  return null;
}

/** Legado 客户端手动验证语义：loginUrl 中调用 startBrowserAwait 时需由用户在浏览器完成人机验证。 */
function needsManualBrowserVerification(source) {
  if (!source || typeof source !== 'object') return false;
  return /startBrowserAwait\s*\(/.test(String(source.loginUrl || ''));
}

function pickRule(ruleObj, keys) {
  for (const k of keys) {
    if (ruleObj && String(ruleObj[k] || '').trim()) return String(ruleObj[k]);
  }
  return '';
}

async function evalField(expr, html, baseUrl, stepLog, fieldName, ctx = {}, jsCtx = {}) {
  if (!expr) return { value: '', status: 'skipped', events: [] };
  const start = Date.now();
  const { $, getDoc, ...restJsCtx } = jsCtx;
  const r = evaluateRule(expr, html, baseUrl, { vars: jsCtx.vars, $, getDoc });
  if (r.needsJs) {
    const js = await runRuleJs(r.jsCode, { html, baseUrl, ...ctx, ...restJsCtx });
    const passed = js.ok === true && String(js.value ?? '').trim() !== '';
    stepLog.push({
      field: fieldName, status: passed ? 'passed' : 'needs_client_test',
      errorKind: passed ? null : (js.errorKind || 'JS_RUNTIME_REQUIRED'), elapsedMs: Date.now() - start,
      events: js.events, value: passed ? redact(js.value).slice(0, 120) : '',
    });
    return { value: js.value, status: passed ? 'passed' : 'needs_client_test', events: js.events, errorKind: passed ? null : (js.errorKind || 'JS_RUNTIME_REQUIRED') };
  }
  const status = r.hits > 0 ? 'passed' : 'failed';
  stepLog.push({
    field: fieldName, status, errorKind: status === 'failed' ? 'CSS_TOKEN_MISS' : null,
    elapsedMs: Date.now() - start, hits: r.hits, value: redact(r.value).slice(0, 120),
  });
  return { value: r.value, status, events: [] };
}

async function extractFirstBook(html, baseUrl, rule, branch, stepLog, jsCtx = {}) {
  const listExpr = pickRule(rule, ['bookList']);
  const sel = selectElements(listExpr, html, baseUrl, { vars: jsCtx.vars });
  if (sel.needsJs) {
    const js = await runRuleJs(sel.jsCode, { html, baseUrl, ...jsCtx });
    const passed = js.ok === true && String(js.value ?? '').trim() !== '';
    stepLog.push({ field: `${branch}.bookList`, status: passed ? 'passed' : 'needs_client_test', errorKind: passed ? null : (js.errorKind || 'JS_RUNTIME_REQUIRED'), elapsedMs: 0, events: js.events });
    return { book: null, status: passed ? 'passed' : 'needs_client_test', errorKind: passed ? null : (js.errorKind || 'JS_RUNTIME_REQUIRED'), events: js.events };
  }
  if (sel.hits === 0) {
    stepLog.push({ field: `${branch}.bookList`, status: 'failed', errorKind: 'CSS_TOKEN_MISS', hits: 0 });
    return { book: null, status: 'failed', errorKind: 'CSS_TOKEN_MISS', events: [] };
  }
  const $ = sel.$;
  const nameExpr = pickRule(rule, ['name']);
  const urlExpr = pickRule(rule, ['bookUrl']);
  const tocExpr = pickRule(rule, ['tocUrl']);
  let book = null;
  let fieldNeedsJs = false;
  const jsEvents = [];
  for (let i = 0; i < sel.elements.length; i++) {
    const rootEl = sel.elements.eq(i);
    const rootHtml = $.html(rootEl);
    const evalRel = async (expr) => {
      if (!expr) return { value: '', needsJs: false };
      const r = evaluateRule(expr, rootHtml, baseUrl, { $, root: rootEl, vars: jsCtx.vars });
      if (!r.needsJs) return { value: r.value.trim(), needsJs: false };
      // 只读 @js: 在隔离沙箱内求值；java.getElement 等映射到当前行已解析 DOM，禁网
      // 支持内联形式 tag.a.0@data-bid@js:...（r.jsPrefix 为前段选择器结果）与 @js: 前缀形式
      const prefix = r.jsPrefix !== undefined ? r.jsPrefix : String(expr).split(/@js:/i)[0].trim();
      const prior = prefix ? evaluateRule(prefix, rootHtml, baseUrl, { $, root: rootEl, vars: jsCtx.vars }).value : '';
      const js = await runRuleJs(r.jsCode, { html: rootHtml, baseUrl, result: prior, ...jsCtx });
      for (const ev of js.events || []) jsEvents.push({ field: `${branch}.js`, ...ev });
      if (!js.ok) fieldNeedsJs = true;
      return { value: (js.ok ? js.value : '').trim(), needsJs: !js.ok };
    };
    const name = (await evalRel(nameExpr)).value.split('\n')[0] || '';
    const bookUrl = (await evalRel(urlExpr)).value.split('\n')[0] || '';
    if (!name && !bookUrl) continue; // skip header/empty rows, like KUreader
    book = { name, bookUrl, tocUrl: tocExpr ? (await evalRel(tocExpr)).value : '' };
    break;
  }
  if (!book) {
    const status = fieldNeedsJs ? 'needs_client_test' : 'failed';
    stepLog.push({ field: `${branch}.bookList`, status, hits: sel.hits, value: fieldNeedsJs ? '字段规则含 @js:，需客户端实测' : '无有效首条' });
    return { book: null, status, errorKind: fieldNeedsJs ? 'JS_RUNTIME_REQUIRED' : 'BOOK_FIELDS_EMPTY', events: jsEvents };
  }
  stepLog.push({ field: `${branch}.bookList`, status: 'passed', hits: sel.hits, value: redact(book.name).slice(0, 120) });
  return { book, status: 'passed', errorKind: null, events: jsEvents };
}

/**
 * 定位「部分链路失败（PARTIAL_CHAIN）」具体是哪条链路没过：
 * 优先列出 status=failed 的环节；没有 failed 时按链路顺序找卡住的第一环
 * （搜索链接不可解析 / 搜索命中但首条书缺链接导致后续 skipped / 详情规则缺失被跳过）。
 */
const STAGE_LABELS = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
function failedStages(stage) {
  const s = stage || {};
  const keys = ['search', 'discovery', 'info', 'toc', 'content'];
  const failed = keys.filter((k) => s[k] && s[k].status === 'failed');
  if (failed.length) return failed;
  if (s.search && s.search.status === 'not_applicable') return ['search'];
  if (s.search && s.search.status === 'passed' && s.toc && s.toc.status === 'skipped') return ['search'];
  if (s.discovery && s.discovery.status === 'passed' && s.toc && s.toc.status === 'skipped') return ['discovery'];
  if (s.info && (s.info.status === 'skipped' || s.info.status === 'needs_client_test')) return ['info'];
  if (s.toc && s.toc.status === 'skipped' && s.content && s.content.status === 'passed') return ['toc'];
  return [];
}

async function checkSourceImpl(source, opts = {}) {
  const started = Date.now();
  const startedAt = new Date().toISOString();
  const s0 = validateS0(source);
  const baseUrl = String(source.bookSourceUrl || '');
  const log = [];
  const steps = [];
  const evidence = [];
  const kuyueGroups = new Set();
  const sandboxEvents = [];
  const stage = {
    search: { status: 'not_applicable', error_kind: null, latency_ms: 0, reason: '' },
    discovery: { status: 'not_applicable', error_kind: null, latency_ms: 0, reason: '' },
    info: { status: 'skipped', error_kind: null, latency_ms: 0, reason: '无首条书，跳过详情' },
    toc: { status: 'skipped', error_kind: null, latency_ms: 0, reason: '无首条书，跳过目录' },
    content: { status: 'skipped', error_kind: null, latency_ms: 0, reason: '无首条书，跳过正文' },
  };

  const addLog = (phase, message, extra = {}) => {
    const item = { at: new Date().toISOString(), phase, message, ...extra };
    log.push(item);
    return item;
  };
  // 请求前统一预检：含未解析占位符/尖括号/控制字符的 URL 绝不进入 httpGet/httpRequest
  const invalidUrlResponse = (url, phase, reason) => {
    const safe = safeUrlField(url);
    addLog(phase, `INVALID_URL / TEMPLATE_UNRESOLVABLE：${reason} · ${redact(safe)}`, { status: 'failed', error_kind: 'INVALID_URL' });
    return {
      ok: false, status: 0, body: '', contentType: '', charset: '', bytes: 0, elapsedMs: 0,
      url: safe, finalUrl: safe, error: reason, error_kind: 'INVALID_URL',
    };
  };
  // 全局 header / 同源 Cookie 参与所有阶段请求（对齐 Tthfyth/source 的 source.header 与 CookieStore 语义）
  const sourceHeaders = parseSourceHeader(source.header);
  const sharedCookies = new Map();
  // 一次性人工验证会话（由调用方内存态传入）：仅按 origin 注入，不写库、不写日志、不进导出/prompt
  const sessionCookies = opts.sessionCookies instanceof Map ? opts.sessionCookies
    : (opts.sessionCookies && typeof opts.sessionCookies === 'object' ? opts.sessionCookies : null);
  const sessionUserAgent = typeof opts.sessionUserAgent === 'string'
    ? opts.sessionUserAgent.trim().slice(0, 256) : '';
  const hasHeader = (headers, name) => Object.keys(headers).some((k) => k.toLowerCase() === name);
  const mergeCookiePairs = (session, existing) => {
    const jar = new Map();
    for (const part of String(session || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
    }
    for (const part of String(existing || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
    }
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  };
  const withSourceRequestOpts = (url, requestOpts = {}) => {
    const headers = { ...sourceHeaders, ...(requestOpts.headers || {}) };
    const origin = cookieOrigin(url);
    const existingCookie = hasHeader(headers, 'cookie') ? headers.Cookie || headers.cookie : '';
    const sessionCookie = origin && sessionCookies ? (sessionCookies.get(origin) || '') : '';
    const jarCookie = sharedCookies.get(origin) || '';
    const merged = mergeCookiePairs(jarCookie, mergeCookiePairs(sessionCookie, existingCookie));
    if (merged) headers.Cookie = merged;
    else if (existingCookie) headers.Cookie = existingCookie;
    if (sessionUserAgent && !hasHeader(headers, 'user-agent')) headers['User-Agent'] = sessionUserAgent;
    return { ...requestOpts, ...(Object.keys(headers).length ? { headers } : {}) };
  };
  const absorbCookies = (url, resp) => {
    if (resp && resp.setCookies) mergeSetCookie(sharedCookies, resp.finalUrl || url, resp.setCookies);
    return resp;
  };
  const guardedHttpRequest = async (url, requestOpts, phase) => {
    const bad = validateRequestUrl(url);
    if (bad) return invalidUrlResponse(url, phase, bad);
    return absorbCookies(url, await httpRequest(url, withSourceRequestOpts(url, requestOpts)));
  };
  const guardedHttpGet = async (url, getOpts, phase) => {
    const bad = validateRequestUrl(url);
    if (bad) return invalidUrlResponse(url, phase, bad);
    return absorbCookies(url, await httpGet(url, withSourceRequestOpts(url, getOpts)));
  };

  // 脚本实测开关：默认关闭（只读沙箱，不自动联网）；开启后由独立低权限进程自行创建受控 syncHttp
  // P0-4：此处不再注入任何函数型依赖，scriptProbe 仅传递可序列化策略参数
  const scriptProbe = opts.scriptProbe === true;
  const sharedVars = Object.create(null);
  const vars = Object.create(null); // Legado 声明式 @put:/@get: 共享变量（与脚本 sharedVars 分离但同源生命周期）
  // P0-3/B3：jsLib 已作为独立字段传输，从 source 副本剥离避免重复序列化撑爆 payload 上限
  const sourceForProbe = { ...source };
  delete sourceForProbe.jsLib;
  const probeCtx = (extra = {}) => ({
    scriptProbe,
    sharedVars,
    sharedCookies,
    vars,
    timeoutMs: opts.scriptProbeTimeoutMs || opts.timeoutMs || 10000,
    maxRequests: opts.maxRequests,
    jsLib: source.jsLib || undefined,
    source: sourceForProbe,
    baseUrl,
    key: PROBE_KEYS[0],
    page: 1,
    allowPrivate: opts.allowPrivate,
    ...extra,
  });

  if (s0.length) {
    addLog('S0', '契约校验失败: ' + s0.join('; '), { status: 'failed' });
    return { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', stage_matrix: stage, all_four_pass: false, kuyue_groups: [], kuyue_invalid_group_names: [], steps, log, evidence, sandbox_events: [], isolation: { isolated: true, degraded: false, reasons: [], scriptProbe }, checked_at: startedAt, duration_ms: Date.now() - started, s0_errors: s0 };
  }
  addLog('S0', '契约校验通过（字段类型与必需规则键齐全）', { status: 'passed' });

  // loginUrl 前置登录态建立（对齐 Legado / Tthfyth）：仅同源 Cookie 进入共享罐，失败软降级，不影响主判据
  const loginUrl = typeof source.loginUrl === 'string' ? source.loginUrl.trim() : '';
  if (loginUrl && !validateRequestUrl(loginUrl)) {
    try {
      const lr = await guardedHttpRequest(loginUrl, {
        timeoutMs: Math.min(4000, opts.timeoutMs || 10000),
        headers: source.loginHeader ? parseSourceHeader(source.loginHeader) : undefined,
      }, 'LOGIN');
      addLog('LOGIN', lr.ok
        ? `登录态初始化完成（HTTP ${lr.status}），继续校验`
        : `登录态初始化返回 HTTP ${lr.status}，继续按公开内容校验`, { status: lr.ok ? 'passed' : 'failed' });
    } catch (e) {
      addLog('LOGIN', '登录态初始化异常，继续按公开内容校验：' + redact(String(e.message || e)).slice(0, 120), { status: 'failed' });
    }
  }
  if (needsManualBrowserVerification(source)) {
    addLog('LOGIN', '该源 loginUrl 使用 java.startBrowserAwait：需由用户在浏览器完成人机验证，再通过「人工验证后继续」传入会话 Cookie', { status: 'needs_client_test' });
  }

  let entryBook = null;
  let entryBranch = null;
  let searchHtml = '';
  let discoveryHtml = '';
  let searchBase = baseUrl;
  let discoveryBase = baseUrl;

  // ---- Search branch ----
  let searchExpr = source.searchUrl;
  let searchAborted = false;
  const sp = parseSearchUrl(searchExpr, baseUrl);
  if (sp.disabled) {
    stage.search = { status: 'not_applicable', error_kind: null, latency_ms: 0, reason: '搜索入口已禁用（searchUrl 为空或 -），将尝试发现入口' };
    addLog('SEARCH', 'searchUrl 为空或 -，跳过搜索分支', { status: 'skipped' });
  } else if (sp.script) {
    if (!scriptProbe) {
      stage.search = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: 'searchUrl 为 @js: 脚本，需客户端实测（开启脚本实测可代跑）' };
      addLog('SEARCH', 'searchUrl 使用 @js: 脚本，未开启脚本实测', { status: 'needs_client_test' });
      searchAborted = true;
    } else {
      const js = await runRuleJs(sp.script, probeCtx({ outputHints: ['result', 'searchUrl', 'url'] }));
      (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'SEARCH', ...e }));
      if (!js.ok || !js.value.trim()) {
        stage.search = { status: 'needs_client_test', error_kind: js.errorKind || 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: `searchUrl 脚本实测未得到地址（${js.errorKind || '空结果'}）` };
        addLog('SEARCH', `searchUrl 脚本实测失败: ${js.errorKind || '空结果'}`, { status: 'needs_client_test' });
        searchAborted = true;
      } else {
        searchExpr = js.value.trim();
        addLog('SEARCH', `searchUrl 脚本实测得到 ${redactUrl(searchExpr)}`, { status: 'passed' });
      }
    }
  } else if (sp.error) {
    stage.search = { status: 'not_applicable', error_kind: null, latency_ms: 0, reason: sp.error };
    kuyueGroups.add('搜索链接规则为空');
    addLog('SEARCH', sp.error, { status: 'skipped' });
  }
  if (!sp.disabled && !sp.error && !searchAborted) {
    // 对齐客户端：ruleSearch.checkKeyWord 是源作者声明的校验关键词，优先作为首个探测词
    const checkKeyword = String(((source.ruleSearch || {}).checkKeyWord) || '').trim();
    const probeKeys = checkKeyword && checkKeyword !== '-' && !PROBE_KEYS.includes(checkKeyword)
      ? [checkKeyword, ...PROBE_KEYS] : PROBE_KEYS;
    for (let ki = 0; ki < probeKeys.length; ki++) {
      const key = probeKeys[ki];
      const parsed = parseSearchUrl(searchExpr, baseUrl, key);
      if (parsed.error) {
        stage.search = { status: 'not_applicable', error_kind: null, latency_ms: 0, reason: parsed.error };
        kuyueGroups.add('搜索链接规则为空');
        addLog('SEARCH', parsed.error, { status: 'skipped' });
        break;
      }
      if (parsed.blocking_reason) {
        stage.search = { status: 'failed', error_kind: parsed.error_kind || 'TEMPLATE_UNRESOLVABLE', latency_ms: 0, reason: parsed.blocking_reason };
        addLog('SEARCH', parsed.blocking_reason, { status: 'failed', error_kind: parsed.error_kind || 'TEMPLATE_UNRESOLVABLE' });
        break;
      }
      if (parsed.inlineScript && scriptProbe) {
        const js = await runRuleJs(parsed.inlineScript, probeCtx({ key, page: 1, html: '', baseUrl, outputHints: ['result'] }));
        (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'SEARCH', ...e }));
        if (js.ok && /^https?:\/\//i.test(js.value.trim())) parsed.url = js.value.trim();
      }
      const t0 = Date.now();
      try {
        const options = parsed.options || {};
        const body = options.body || undefined;
        const resp = await guardedHttpRequest(parsed.url, {
          timeoutMs: opts.timeoutMs || 10000,
          method: options.method || 'GET',
          body,
          headers: options.headers || undefined,
          signal: opts.signal,
          allowPrivate: opts.allowPrivate,
        }, 'SEARCH');
        stage.search.latency_ms += Date.now() - t0;
        searchHtml = resp.body;
        searchBase = resp.finalUrl;
        evidence.push({ phase: 'SEARCH', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        addLog('SEARCH', `HTTP ${resp.status} ${resp.charset} ${resp.bytes}字节 ${resp.elapsedMs}ms · ${redactUrl(resp.url)}`, { status: resp.ok ? 'passed' : 'failed', http_status: resp.status });
        const isJsonResponse = /json/i.test(resp.contentType || '') || /^[\s]*[\[{]/.test(resp.body || '');
        const isJsonPathRule = looksLikeJsonPathRule((source.ruleSearch || {}).bookList)
          || /<js>|@js:/i.test(String((source.ruleSearch || {}).bookList || '').split('||')[0]);
        // 空结果判定放到列表解析失败之后：结果页侧栏/推荐位常含「没有找到」等文案，
        // 若在解析前判定会把有结果的页面误判为空结果。
        const searchBlock = detectAntiCrawl(resp, { isSearch: false });
        if (searchBlock) {
          stage.search = { status: 'failed', error_kind: searchBlock.kind, latency_ms: stage.search.latency_ms, reason: searchBlock.reason };
          kuyueGroups.add(/403|429|RATE_LIMITED|CF_CHALLENGE|ANTI_CRAWL/i.test(searchBlock.kind) ? '反爬拦截' : '网站失效');
          addLog('SEARCH', `HTTP ${resp.status} · ${searchBlock.reason}`, { status: 'failed', http_status: resp.status });
          break;
        }
        if (!resp.ok) {
          stage.search = { status: 'failed', error_kind: 'HTTP_' + resp.status, latency_ms: stage.search.latency_ms, reason: '搜索端点 HTTP ' + resp.status };
          kuyueGroups.add(resp.status === 403 || resp.status === 429 ? '反爬拦截' : '网站失效');
          break;
        }
        let br;
        if (isJsonResponse && isJsonPathRule) {
          br = await extractFirstBookFromJson(resp.body, resp.finalUrl, source.ruleSearch || {}, '搜索', steps,
            probeCtx({ key, json: null, outputHints: ['result', 'Json', 'json', 'name', 'bookUrl'] }));
          (br.events || []).forEach((e) => sandboxEvents.push({ phase: 'SEARCH', ...e }));
          if (br.status === 'needs_client_test') {
            stage.search = { status: 'needs_client_test', error_kind: br.errorKind || 'JS_RUNTIME_REQUIRED', latency_ms: stage.search.latency_ms, reason: 'JSON 响应规则含脚本，需客户端实测（开启脚本实测可代跑）' };
            addLog('SEARCH', 'JSON 响应规则含 @js: 脚本，按软失败处理（不自动禁用）', { status: 'needs_client_test' });
            break;
          }
        } else {
          br = await extractFirstBook(resp.body, resp.finalUrl, source.ruleSearch || {}, '搜索', steps,
            probeCtx({ outputHints: ['result', 'Json', 'json', 'name', 'bookUrl'] }));
          (br.events || []).forEach((e) => sandboxEvents.push({ phase: 'SEARCH', ...e }));
        }
        if (br.status === 'needs_client_test') {
          stage.search = { status: 'needs_client_test', error_kind: br.errorKind || 'JS_RUNTIME_REQUIRED', latency_ms: stage.search.latency_ms, reason: '搜索列表规则含脚本，需客户端实测' };
          break;
        }
        if (br.status === 'failed' || !br.book) {
          stage.search = { status: 'failed', error_kind: 'CSS_TOKEN_MISS', latency_ms: stage.search.latency_ms, reason: 'ruleSearch.bookList 未命中' };
          // 空结果页/空 JSON 换词复核，避免把「无搜索结果」误判为「搜索失效」
          if (looksLikeEmptySearch(resp) && ki + 1 < probeKeys.length) {
            addLog('SEARCH', `探测词「${key}」未命中且响应为空结果，换词复核`, { status: 'failed' });
            continue;
          }
          if (looksLikeEmptySearch(resp)) {
            stage.search = { status: 'failed', error_kind: 'EMPTY_SEARCH_RESULT', latency_ms: stage.search.latency_ms, reason: '所有探测词均无匹配结果（不代表规则失效）' };
            addLog('SEARCH', '所有探测词均无匹配结果，按软失败处理（不写「搜索失效」）', { status: 'failed' });
            break;
          }
          kuyueGroups.add('搜索失效');
          addLog('SEARCH', 'ruleSearch.bookList 未命中 → 酷阅分组「搜索失效」', { status: 'failed' });
          break;
        }
        stage.search = { status: 'passed', error_kind: null, latency_ms: stage.search.latency_ms, reason: `命中首条书「${redact(br.book.name)}」` };
        entryBook = br.book; entryBranch = '搜索';
        addLog('SEARCH', `命中首条书「${redact(br.book.name)}」 bookUrl=${redact(br.book.bookUrl)}`, { status: 'passed' });
        break;
      } catch (e) {
        if (opts.signal && opts.signal.aborted) throw e;
        stage.search = { status: 'failed', error_kind: /timeout|abort/i.test(e.message) ? 'READ_TIMEOUT' : 'UNREACHABLE', latency_ms: stage.search.latency_ms + Date.now() - t0, reason: String(e.message).slice(0, 160) };
        kuyueGroups.add(/timeout|abort/i.test(e.message) ? '校验超时' : '网站失效');
        addLog('SEARCH', '请求失败: ' + String(e.message).slice(0, 160), { status: 'failed' });
        break;
      }
    }
  }

  // ---- Discovery branch ----
  // 尊重书源自身的 enabledExplore 开关；但搜索入口被禁用（searchUrl 为空/-）时，发现入口是唯一入口，必须尝试
  const exploreDisabled = source.enabledExplore === false && !sp.disabled;
  let eps = exploreDisabled ? [] : parseExploreUrls(source.exploreUrl, baseUrl);
  const exploreHasScript = eps.some((x) => x.script || x.error);
  let exploreScriptFailed = false;
  if (exploreHasScript && scriptProbe) {
    const resolved = [];
    for (const ep of eps) {
      if (ep.script) {
        const js = await runRuleJs(ep.script, probeCtx({ outputHints: ['result', 'exploreUrl', 'url'] }));
        (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'DISCOVERY', ...e }));
        if (js.ok && js.value.trim()) {
          addLog('DISCOVERY', `exploreUrl 脚本实测得到 ${redactUrl(js.value.trim())}`, { status: 'passed' });
          resolved.push(...parseExploreUrls(js.value.trim(), baseUrl));
        } else {
          exploreScriptFailed = true;
          addLog('DISCOVERY', `exploreUrl 脚本实测失败: ${js.errorKind || '空结果'}`, { status: 'needs_client_test' });
        }
      } else if (ep.error) {
        exploreScriptFailed = true;
      } else if (ep.url) resolved.push(ep);
    }
    eps = resolved;
  }
  if (exploreHasScript && !scriptProbe) {
    stage.discovery = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: '发现地址含 <js>/@js: 脚本或非标准形态，需客户端实测（开启脚本实测可代跑）' };
    addLog('DISCOVERY', 'exploreUrl 含脚本/非标准形态，未开启脚本实测', { status: 'needs_client_test' });
  } else if (exploreScriptFailed && !eps.length) {
    stage.discovery = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: 'exploreUrl 脚本实测未得到地址' };
    addLog('DISCOVERY', 'exploreUrl 脚本实测未得到地址，按软失败处理', { status: 'needs_client_test' });
  } else if (!eps.length) {
    stage.discovery = {
      status: 'not_applicable', error_kind: null, latency_ms: 0,
      reason: exploreDisabled ? '发现页已关闭（enabledExplore=false），跳过发现分支' : '无发现地址',
    };
    addLog('DISCOVERY', exploreDisabled ? 'enabledExplore=false，按书源设置跳过发现分支' : '无发现地址，跳过发现分支', { status: 'skipped' });
  } else {
    const candidates = eps.filter((x) => x.url).slice(0, 3);
    for (const ep of candidates) {
      const t0 = Date.now();
      let epUrl = String(ep.url).trim();
      if (scriptProbe) {
        const inline = extractInlineJs(epUrl);
        if (inline !== null) {
          const js = await runRuleJs(inline, probeCtx({ html: '', baseUrl, result: '', outputHints: ['result', 'url'] }));
          (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'DISCOVERY', ...e }));
          if (js.ok && js.value.trim()) epUrl = js.value.trim();
        }
      }
      try { if (!/^https?:\/\//i.test(epUrl)) epUrl = new URL(epUrl, baseUrl).toString(); }
      catch (_) { /* 交由预检/ httpGet 报错 */ }
      try {
        const resp = await guardedHttpGet(epUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal, allowPrivate: opts.allowPrivate }, 'DISCOVERY');
        stage.discovery.latency_ms += Date.now() - t0;
        discoveryHtml = resp.body;
        discoveryBase = resp.finalUrl;
        evidence.push({ phase: 'DISCOVERY', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        addLog('DISCOVERY', `HTTP ${resp.status} ${resp.charset} ${resp.bytes}字节 · ${redactUrl(resp.url)}`, { status: resp.ok ? 'passed' : 'failed', http_status: resp.status });
        if (!resp.ok) {
          stage.discovery = { status: 'failed', error_kind: 'HTTP_' + resp.status, latency_ms: stage.discovery.latency_ms, reason: `发现端点 HTTP ${resp.status}` };
          kuyueGroups.add('网站失效');
          continue;
        }
        const isJsonResponse = /json/i.test(resp.contentType || '') || /^[\s]*[\[{]/.test(resp.body || '');
        // ruleExplore 未填字段回退到 ruleSearch（Legado 常见写法，避免为空导致整条发现链路误判）
        const exploreRule = {
          ...(source.ruleSearch || {}),
          ...Object.fromEntries(Object.entries(source.ruleExplore || {}).filter(([, v]) => String(v || '').trim())),
        };
        const isJsonPathRule = looksLikeJsonPathRule(exploreRule.bookList)
          || /<js>|@js:/i.test(String(exploreRule.bookList || '').split('||')[0]);
        const br = (isJsonResponse && isJsonPathRule)
          ? await extractFirstBookFromJson(resp.body, resp.finalUrl, exploreRule, '发现', steps,
            probeCtx({ outputHints: ['result', 'Json', 'json', 'name', 'bookUrl'] }))
          : await extractFirstBook(resp.body, resp.finalUrl, exploreRule, '发现', steps,
            probeCtx({ outputHints: ['result', 'Json', 'json', 'name', 'bookUrl'] }));
        (br.events || []).forEach((e) => sandboxEvents.push({ phase: 'DISCOVERY', ...e }));
        if (br.status === 'needs_client_test') {
          stage.discovery = { status: 'needs_client_test', error_kind: br.errorKind || 'JS_RUNTIME_REQUIRED', latency_ms: stage.discovery.latency_ms, reason: '发现列表规则含 @js: 脚本' };
          break;
        }
        if (br.status === 'failed' || !br.book) {
          stage.discovery = { status: 'failed', error_kind: 'CSS_TOKEN_MISS', latency_ms: stage.discovery.latency_ms, reason: 'ruleExplore.bookList 未命中' };
          kuyueGroups.add('发现失效');
          addLog('DISCOVERY', 'ruleExplore.bookList 未命中 → 酷阅分组「发现失效」', { status: 'failed' });
          continue;
        }
        stage.discovery = { status: 'passed', error_kind: null, latency_ms: stage.discovery.latency_ms, reason: `命中首条书「${redact(br.book.name)}」` };
        if (!entryBook) { entryBook = br.book; entryBranch = '发现'; }
        addLog('DISCOVERY', `命中首条书「${redact(br.book.name)}」`, { status: 'passed' });
        break;
      } catch (e) {
        if (opts.signal && opts.signal.aborted) throw e;
        stage.discovery = { status: 'failed', error_kind: /timeout|abort/i.test(e.message) ? 'READ_TIMEOUT' : 'UNREACHABLE', latency_ms: stage.discovery.latency_ms + Date.now() - t0, reason: String(e.message).slice(0, 160) };
        kuyueGroups.add('网站失效');
        addLog('DISCOVERY', '请求失败: ' + String(e.message).slice(0, 160), { status: 'failed' });
      }
    }
  }

  // ---- checkBook: info / toc / content ----
  if (entryBook && entryBranch) {
    const prefix = entryBranch; // 搜索 / 发现
    let book = entryBook;
    const bookUrl = entryBook.bookUrl ? new URL(entryBook.bookUrl, entryBranch === '搜索' ? searchBase : discoveryBase).toString() : '';
    let detailHtml = '';
    let tocNeedsClientTest = false;
    // 1) info (only when tocUrl blank, matching 酷阅)
    if (!book.tocUrl && bookUrl) {
      const t0 = Date.now();
      try {
        const resp = await guardedHttpGet(bookUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal, allowPrivate: opts.allowPrivate }, 'INFO');
        stage.info.latency_ms = Date.now() - t0;
        detailHtml = resp.body;
        evidence.push({ phase: 'INFO', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        const block = detectAntiCrawl(resp);
        if (block) {
          stage.info = { status: 'failed', error_kind: block.kind, latency_ms: stage.info.latency_ms, reason: block.reason };
          kuyueGroups.add('网站失效');
          addLog('INFO', `HTTP ${resp.status} · ${block.reason}`, { status: 'failed', http_status: resp.status });
        } else {
        // Legado ruleBookInfo.init 可包含 @put:{...} 变量预取，须先于详情字段求值
        let $detailDoc = null;
        const detailDoc = () => ($detailDoc || ($detailDoc = loadDoc(resp.body)));
        const initExpr = pickRule(source.ruleBookInfo || {}, ['init']);
        if (initExpr) {
          const ir = evaluateRule(initExpr, resp.body, resp.finalUrl, { vars, getDoc: detailDoc });
          if (ir.needsJs) {
            sandboxEvents.push({ phase: 'INFO', kind: 'init_js_unsupported', reason: 'ruleBookInfo.init 含脚本，按客户端实测处理' });
          }
          addLog('INFO', `ruleBookInfo.init=${ir.needsJs ? 'needs_client_test' : 'passed'}（@put 变量 ${Object.keys(vars).length} 项）`, { status: ir.needsJs ? 'needs_client_test' : 'passed' });
        }
        const nameExpr = pickRule(source.ruleBookInfo || {}, ['name']);
        const info = await evalField(nameExpr, resp.body, resp.finalUrl, steps, 'info.name', { result: resp.body },
          probeCtx({ outputHints: ['result', 'name'], getDoc: detailDoc }));
        // 未提供 ruleBookInfo.name 是可选字段缺失，不是详情链路失败（酷阅仅在有规则时校验）
        stage.info.status = info.status === 'skipped' ? 'passed' : info.status;
        stage.info.error_kind = info.status === 'skipped' ? null : (info.errorKind || null);
        stage.info.reason = info.status === 'skipped'
          ? '未提供 ruleBookInfo.name，按酷阅逻辑跳过详情字段校验'
          : `ruleBookInfo.name=${info.status}${info.errorKind ? ' (' + info.errorKind + ')' : ''}`;
        (info.events || []).forEach((e) => sandboxEvents.push({ phase: 'INFO', ...e }));
        if (info.status === 'passed' && info.errorKind === 'JS_SANDBOX_NETWORK_BLOCKED') kuyueGroups.add('js失效');
        const tocExpr = pickRule(source.ruleBookInfo || {}, ['tocUrl']);
        if (tocExpr) {
          const tr = evaluateRule(tocExpr, resp.body, resp.finalUrl, { vars, getDoc: detailDoc });
          if (tr.value) {
            book.tocUrl = new URL(tr.value.trim().split('\n')[0], resp.finalUrl).toString();
          } else if (tr.needsJs) {
            // Legado 允许 ruleBookInfo.tocUrl 用 <js>/@js: 动态拼接目录地址（如按 novelId 调接口）；
            // 无联网调用时在沙箱中求值，含联网调用则记 needs_client_test 而非误判「目录失效」。
            const code = String(tr.jsCode || '').replace(/\b(tocurl|tocUrl|toc_url)\s*=/g, 'result =');
            const js = await runRuleJs(code, probeCtx({ html: resp.body, baseUrl: resp.finalUrl, outputHints: ['result', 'tocurl', 'tocUrl'] }));
            (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'INFO', ...e }));
            if (js.ok && js.value.trim()) {
              try { book.tocUrl = new URL(js.value.trim().split('\n')[0], resp.finalUrl).toString(); } catch (_) {}
            } else if (js.errorKind === 'JS_SANDBOX_NETWORK_BLOCKED' || js.errorKind === 'JS_SANDBOX_ERROR') {
              tocNeedsClientTest = true;
            }
          }
        }
        addLog('INFO', `HTTP ${resp.status} · ruleBookInfo.name=${info.status} ${redact(info.value).slice(0, 60)}`, { status: info.status });
        }
      } catch (e) {
      if (opts.signal && opts.signal.aborted) throw e;
        stage.info = { status: 'failed', error_kind: 'UNREACHABLE', latency_ms: Date.now() - t0, reason: String(e.message).slice(0, 160) };
        addLog('INFO', '详情页请求失败: ' + String(e.message).slice(0, 120), { status: 'failed' });
      }
    } else {
      stage.info = { status: 'passed', error_kind: null, latency_ms: 0, reason: '首条书已有 tocUrl，按酷阅逻辑跳过详情' };
    }
    // 2) toc
    const tocUrl = book.tocUrl || bookUrl;
    if (tocNeedsClientTest) {
      stage.toc = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: 'ruleBookInfo.tocUrl 含脚本联网/动态逻辑，需客户端实测' };
      addLog('TOC', 'tocUrl 脚本无法在离线沙箱求值，按软失败处理（不写目录失效）', { status: 'needs_client_test' });
    } else if (tocUrl && (source.bookSourceType === undefined || source.bookSourceType !== 3)) {
      const t0 = Date.now();
      try {
        const resp = await guardedHttpGet(tocUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal, allowPrivate: opts.allowPrivate }, 'TOC');
        stage.toc.latency_ms = Date.now() - t0;
        evidence.push({ phase: 'TOC', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        const block = detectAntiCrawl(resp);
        if (block) {
          stage.toc = { status: 'failed', error_kind: block.kind, latency_ms: stage.toc.latency_ms, reason: block.reason };
          kuyueGroups.add(`${prefix}目录失效`);
          addLog('TOC', `HTTP ${resp.status} · ${block.reason}`, { status: 'failed', http_status: resp.status });
        } else {
        const expr = pickRule(source.ruleToc || {}, ['chapterList']);
        const isJsonToc = /json/i.test(resp.contentType || '') || /^[\s]*[\[{]/.test(resp.body || '');
        const jsonPathExpr = expr.split('||')[0].trim().startsWith('$');
        let chapters = [];
        let tocNeedsJs = false;
        let jsonFirstChapterUrl = '';
        // 目录页 DOM 按需解析一次，供 chapterList / chapterUrl / 首章提取复用（避免同页 3–6 次 cheerio.load）
        let $tocDoc = null;
        const tocDoc = () => ($tocDoc || ($tocDoc = loadDoc(resp.body)));
        if (isJsonToc && jsonPathExpr) {
          // JSON 目录接口（如晋江 chapterList API）：离线 JSONPath 解析章节数组
          try {
            const doc = JSON.parse(resp.body);
            const r = evalSimpleJsonPath(doc, expr.split('||')[0]);
            const arr = Array.isArray(r.value) ? r.value : (r.value ? [r.value] : []);
            const nameKey = String((source.ruleToc || {}).chapterName || '').replace(/^[$@.]+/, '').split(/[|<@]/)[0].trim();
            chapters = arr.map((x) => {
              if (x && typeof x === 'object') return String(x[nameKey] ?? x.chaptername ?? x.title ?? x.name ?? '');
              return String(x ?? '');
            }).filter(Boolean);
            // JSON 目录接口：按首章字段展开 ruleToc.chapterUrl 模板（如 ...chapter_newid={{$.chapter_newid}}）
            const urlExpr = String((source.ruleToc || {}).chapterUrl || '').trim();
            const firstItem = arr.find((x) => x && typeof x === 'object');
            if (urlExpr && firstItem) {
              const decl = urlExpr.split(/<js>|@js:/i)[0].trim();
              if (decl.includes('{{')) {
                jsonFirstChapterUrl = decl.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, inner) => {
                  const r = evalSimpleJsonPath(firstItem, inner);
                  return r.ok && r.value !== undefined && r.value !== null ? String(r.value) : '';
                });
              } else if (decl.startsWith('$')) {
                const r = evalSimpleJsonPath(firstItem, decl);
                if (r.ok && r.value !== undefined && r.value !== null) jsonFirstChapterUrl = String(r.value);
              }
            }
          } catch (_) {}
        } else {
          const tr = evaluateRule(expr, resp.body, resp.finalUrl, { vars, getDoc: tocDoc });
          const tocJs = expr.match(/<js>([\s\S]*?)<\/js>/i) || expr.match(/@js:([\s\S]*)$/i);
          if (tr.needsJs || tocJs) {
            // 脚本型 chapterList（如 `ol li a\n<js>...</js>`）：声明式结果作为 result 交给沙箱
            const prefix = String(expr).split(/<js>|@js:/i)[0].trim().replace(/^@css:/i, '');
            const base = prefix ? evaluateRule(prefix, resp.body, resp.finalUrl, { vars, getDoc: tocDoc }).value : '';
            const js = await runRuleJs(tr.needsJs ? tr.jsCode : tocJs[1],
              probeCtx({ html: resp.body, baseUrl: resp.finalUrl, result: base, vars: { src: resp.body }, outputHints: ['result', 'chapters', 'Json'] }));
            (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'TOC', ...e }));
            if (js.ok) chapters = String(js.value || '').split('\n').map((x) => x.trim()).filter(Boolean);
            else tocNeedsJs = true;
          } else {
            chapters = tr.value ? tr.value.split('\n').map((x) => x.trim()).filter(Boolean) : [];
          }
        }
        // volume filtering: title starts with url (酷阅 isVolume && url.startsWith(title))
        const filtered = chapters.filter((c) => !(c.includes('http') && c.indexOf('http') === 0));
        const picked = filtered.slice(0, 2);
        if (tocNeedsJs) {
          stage.toc = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: stage.toc.latency_ms, reason: 'ruleToc.chapterList 含脚本，需客户端实测' };
          addLog('TOC', 'chapterList 脚本无法在离线沙箱求值，按软失败处理（不写目录失效）', { status: 'needs_client_test' });
        } else if (picked.length) {
          stage.toc = { status: 'passed', error_kind: null, latency_ms: stage.toc.latency_ms, reason: `解析出 ${filtered.length} 章，取前 ${picked.length} 章` };
          steps.push({ field: 'toc.chapterList', status: 'passed', hits: filtered.length, value: picked.map((x) => redact(x).slice(0, 60)).join(' | ') });
          addLog('TOC', `HTTP ${resp.status} · chapterList 命中 ${filtered.length} 章 → ${picked.map((x) => redact(x).slice(0, 40)).join(' | ')}`, { status: 'passed' });
          // 3) content: first chapter page (URL from chapter list or toc page)
          const $toc = tocDoc();
          const firstRow = $toc('tr[itemprop~=chapter]').first();
          let firstLink = firstRow.find('a[href]').first();
          let firstHref = jsonFirstChapterUrl || firstLink.attr('href') || '';
          let firstTitle = firstRow.text().trim();
          const chapterExpr = pickRule(source.ruleToc || {}, ['chapterUrl']);
          // 通用回退：非 tr[itemprop~=chapter] 的站点从 ruleToc.chapterUrl 或章节列表 CSS 提取首章链接
          if (!firstHref) {
            const declarative = chapterExpr.split(/<js>|@js:/i)[0].trim().replace(/^@css:/i, '');
            // 优先在「首章元素」内应用 chapterUrl 规则（与 Legado 逐章求值语义一致），避免误取页面首个 <a>
            if (declarative && !isScriptRule(chapterExpr)) {
              const listSel = selectElements(expr, resp.body, resp.finalUrl, { $: $toc });
              if (listSel.elements && listSel.elements.length) {
                // 章节列表可能混有分组标题（如 <h2>专题</h2>），逐个尝试直到取到首章链接
                for (const el of listSel.elements.toArray()) {
                  const $el = $toc(el);
                  const valIn = evaluateRule(declarative, resp.body, resp.finalUrl, { vars, $: $toc, root: $el }).value;
                  const href = String(valIn || '').split('\n').map((x) => x.trim())
                    .find((x) => x && !/^(javascript:|#)/i.test(x)) || '';
                  if (href) { firstHref = href; firstTitle = $el.text().trim(); break; }
                }
              }
              if (!firstHref) {
                const val = evaluateRule(declarative, resp.body, resp.finalUrl, { vars, $: $toc }).value;
                firstHref = val.split('\n').map((x) => x.trim()).find((x) => /^(\/\/|https?:\/\/|\/)/.test(x)) || '';
              }
            }
            if (!firstHref) {
              // chapterList 可能是 `A||B` 多候选，不能把 `||` 原样当作 CSS 列组合器交给 css-select
              const css = String(expr).split('||')[0].replace(/^@css:/i, '').replace(/:(lt|eq|gt|first|last)\([^)]*\)/g, '').trim();
              let $first = $toc();
              if (css) { try { $first = $toc(css).first(); } catch (_) { $first = $toc(); } }
              firstLink = $first.find('a[href]').first();
              if (!firstLink.length) firstLink = $first.is('a[href]') ? $first : $toc('a[href*="chapter"]').first();
              firstHref = firstLink.attr('href') || '';
              firstTitle = firstLink.text().trim();
            }
          }
          // 部分站点把目录 href 里的 & 写成双重转义 &amp;，解码后再拼正文地址
          if (firstHref) firstHref = firstHref.replace(/&amp;/g, '&');
          let chapterUrl = '';
          const jsSuffix = chapterExpr.match(/<js>([\s\S]*?)<\/js>/i) || chapterExpr.match(/@js:([\s\S]*)$/i);
          if (jsSuffix && firstHref) {
            const js = await runRuleJs(jsSuffix[1], probeCtx({
              html: resp.body, baseUrl: resp.finalUrl, result: firstHref,
              vars: { chapter: { title: firstTitle, name: firstTitle } },
              outputHints: ['result', 'chapterUrl', 'chapterurl'],
            }));
            (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'TOC', ...e }));
            if (js.ok && /^https?:\/\//i.test(js.value)) chapterUrl = js.value.trim();
          }
          if (!chapterUrl && firstHref && !/[\s+"]/.test(firstHref)) chapterUrl = new URL(firstHref, resp.finalUrl).toString();
          if (!chapterUrl) chapterUrl = tocUrl;
          const t1 = Date.now();
          try {
            const cr = await guardedHttpGet(chapterUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal, allowPrivate: opts.allowPrivate }, 'CONTENT');
            stage.content.latency_ms = Date.now() - t1;
            evidence.push({ phase: 'CONTENT', url: redactUrl(cr.url), status: cr.status, charset: cr.charset, bytes: cr.bytes, elapsedMs: cr.elapsedMs });
            const block = detectAntiCrawl(cr);
            if (block) {
              stage.content = { status: 'failed', error_kind: block.kind, latency_ms: stage.content.latency_ms, reason: block.reason };
              kuyueGroups.add(`${prefix}正文失效`);
              addLog('CONTENT', `HTTP ${cr.status} · ${block.reason}`, { status: 'failed', http_status: cr.status });
            } else {
            const contentExpr = pickRule(source.ruleContent || {}, ['content']);
            let contentJson;
            try { contentJson = JSON.parse(cr.body); } catch (_) { contentJson = undefined; }
            let $contentDoc = null;
            const contentDoc = () => ($contentDoc || ($contentDoc = loadDoc(cr.body)));
            const crr = evaluateRule(contentExpr, cr.body, cr.finalUrl, { vars, getDoc: contentDoc });
            if (crr.needsJs) {
              // `JSONPath 前缀 + @js:` 规则：先对 JSON 响应求值前缀，作为 result 交给脚本（如 chapter_img_list 换行串）
              let prefixResult = '';
              if (crr.jsPrefix) {
                if (contentJson !== undefined && looksLikeJsonPathRule(crr.jsPrefix)) {
                  const pr = evalSimpleJsonPath(contentJson, crr.jsPrefix.replace(/^@json:/i, '').split('||')[0].trim());
                  if (pr.ok && pr.value !== undefined && pr.value !== null) {
                    prefixResult = typeof pr.value === 'object' ? JSON.stringify(pr.value) : String(pr.value);
                  }
                } else {
                  prefixResult = evaluateRule(crr.jsPrefix, cr.body, cr.finalUrl, { vars, getDoc: contentDoc }).value || '';
                }
              }
              const js = await runRuleJs(crr.jsCode, probeCtx({ html: cr.body, baseUrl: cr.finalUrl, result: prefixResult, json: contentJson, outputHints: ['result', 'Content', 'content'] }));
              stage.content.status = js.ok ? (js.value ? 'passed' : 'failed') : 'needs_client_test';
              stage.content.error_kind = js.errorKind;
              (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'CONTENT', ...e }));
              steps.push({ field: 'content.content', status: stage.content.status, errorKind: stage.content.error_kind, events: js.events });
            } else if (crr.hits > 0) {
              stage.content = { status: 'passed', error_kind: null, latency_ms: stage.content.latency_ms, reason: `正文规则命中 ${redact(crr.value).length} 字` };
              steps.push({ field: 'content.content', status: 'passed', hits: crr.hits, value: redact(crr.value).slice(0, 120) });
            } else {
              stage.content = { status: 'failed', error_kind: 'CONTENT_EMPTY', latency_ms: stage.content.latency_ms, reason: 'ruleContent.content 未命中' };
              kuyueGroups.add(`${prefix}正文失效`);
              steps.push({ field: 'content.content', status: 'failed', errorKind: 'CONTENT_EMPTY' });
            }
            addLog('CONTENT', `HTTP ${cr.status} · ${stage.content.status} · ${stage.content.reason}`, { status: stage.content.status });
            }
          } catch (e) {
      if (opts.signal && opts.signal.aborted) throw e;
            stage.content = { status: 'failed', error_kind: 'UNREACHABLE', latency_ms: Date.now() - t1, reason: String(e.message).slice(0, 160) };
            kuyueGroups.add(`${prefix}正文失效`);
            addLog('CONTENT', '正文页请求失败: ' + String(e.message).slice(0, 120), { status: 'failed' });
          }
        } else {
          stage.toc = { status: 'failed', error_kind: 'TOC_EMPTY', latency_ms: stage.toc.latency_ms, reason: 'ruleToc.chapterList 未解析出章节' };
          kuyueGroups.add(`${prefix}目录失效`);
          steps.push({ field: 'toc.chapterList', status: 'failed', errorKind: 'TOC_EMPTY' });
          addLog('TOC', 'chapterList 无章节 → 酷阅分组「' + prefix + '目录失效」', { status: 'failed' });
        }
        }
      } catch (e) {
      if (opts.signal && opts.signal.aborted) throw e;
        stage.toc = { status: 'failed', error_kind: 'UNREACHABLE', latency_ms: Date.now() - t0, reason: String(e.message).slice(0, 160) };
        kuyueGroups.add(`${prefix}目录失效`);
        addLog('TOC', '目录页请求失败: ' + String(e.message).slice(0, 120), { status: 'failed' });
      }
    }
  }

  // 严格口径：搜索入口存在（非 not_applicable）时必须以搜索通过为准，发现分支不得兜底搜索失败；
  // 仅当搜索入口被禁用/不存在（not_applicable）时才允许发现分支作为主分支。
  const searchPrimary = stage.search.status !== 'not_applicable';
  const primaryPassed = searchPrimary ? stage.search.status === 'passed' : stage.discovery.status === 'passed';
  const allFourPass = primaryPassed
    && stage.info.status === 'passed' && stage.toc.status === 'passed' && stage.content.status === 'passed';

  // authoritative verdict (diagnostic groups never affect this)
  const soft = ['needs_client_test', 'timeout', 'auth_required', 'unknown'];
  let verdict = 'valid';
  let disposition = 'ENABLE';
  let errorKind = null;
  const SEARCH_SOFT_ERROR_KINDS = new Set([
    'READ_TIMEOUT', 'UNREACHABLE', 'CF_CHALLENGE', 'RATE_LIMITED', 'ANTI_CRAWL_BLOCK', 'HTTP_403', 'HTTP_429',
  ]);
  const searchErrKind = String(stage.search.error_kind || '');
  const searchSoftFail = stage.search.status === 'failed'
    && (SEARCH_SOFT_ERROR_KINDS.has(searchErrKind) || /^HTTP_5\d\d$/.test(searchErrKind));
  if ([stage.search, stage.discovery, stage.info, stage.toc, stage.content].some((x) => x.status === 'needs_client_test')) {
    verdict = 'needs_client_test'; disposition = 'REVIEW'; errorKind = 'JS_RUNTIME_REQUIRED';
  } else if (allFourPass) {
    verdict = 'valid'; disposition = 'ENABLE';
  } else if (searchPrimary && stage.search.status === 'failed') {
    // 搜索失败严格：硬失败（规则未命中/空结果/HTTP 异常）判 rule_mismatch / QUARANTINE；超时/连接失败按软失败 REVIEW
    if (stage.search.error_kind === 'EMPTY_SEARCH_RESULT') {
      verdict = 'unknown'; disposition = 'REVIEW'; errorKind = 'EMPTY_SEARCH_RESULT';
    } else if (searchSoftFail) {
      verdict = 'unknown'; disposition = 'REVIEW'; errorKind = 'PARTIAL_CHAIN';
    } else {
      verdict = 'rule_mismatch'; disposition = 'QUARANTINE'; errorKind = 'CSS_TOKEN_MISS';
    }
  } else if (stage.search.status === 'failed' && stage.discovery.status === 'failed') {
    verdict = 'rule_mismatch'; disposition = 'QUARANTINE'; errorKind = 'CSS_TOKEN_MISS';
  } else if (stage.search.error_kind === 'EMPTY_SEARCH_RESULT') {
    verdict = 'unknown'; disposition = 'REVIEW'; errorKind = 'EMPTY_SEARCH_RESULT';
  } else {
    verdict = 'unknown'; disposition = 'REVIEW'; errorKind = 'PARTIAL_CHAIN';
  }
  if (soft.includes(verdict) && disposition === 'ENABLE') disposition = 'REVIEW';

  const groups = [...kuyueGroups];
  const invalidGroups = groups.filter((g) => g.includes('失效') || g === '校验超时');
  const failed = verdict === 'valid' ? [] : failedStages(stage);
  const failedLabels = failed.map((k) => STAGE_LABELS[k] || k);

  addLog('DONE', `verdict=${verdict} / disposition=${disposition} / all_four_pass=${allFourPass} / 失败环节=${failedLabels.join(',') || '无'} / 酷阅分组=${groups.join(',') || '无'}`, { status: verdict });

  return {
    verdict, disposition, error_kind: errorKind, authoritative: true,
    stage_matrix: { ...stage, entry_branch: entryBranch, all_four_pass: allFourPass },
    all_four_pass: allFourPass,
    failed_stages: failed, failed_stage_labels: failedLabels,
    kuyue_groups: groups, kuyue_invalid_group_names: invalidGroups,
    sandbox_events: sandboxEvents,
    isolation: { ...((isolationStore.getStore() && isolationStore.getStore().isolation) || { isolated: true, degraded: false, reasons: [] }), scriptProbe },
    steps, log, evidence,
    checked_at: startedAt, duration_ms: Date.now() - started,
  };
}

function checkSource(source, opts) {
  return isolationStore.run({ isolation: null }, () => checkSourceImpl(source, opts));
}

module.exports = { checkSource, validateS0, parseSearchUrl, parseExploreUrls, expandPageBrackets, extractFirstBookFromJson, redact, redactUrl, failedStages, STAGE_LABELS, needsManualBrowserVerification };
