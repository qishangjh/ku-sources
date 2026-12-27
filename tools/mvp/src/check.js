'use strict';
/**
 * 酷阅 (CalibreMD3 BookSourceCheckRepository) aligned single-source checker.
 * Dual branch (search / discovery) x checkBook (info / toc / content),
 * first-result early stop, volume filtering, first 2 chapters, nextUrl,
 * 10 diagnostic groups, full step-by-step evidence log.
 */
const { httpGet } = require('./fetch');
const { evaluateRule, selectElements, loadDoc, fillTemplate, isScriptRule, extractJs } = require('./rules');
const { runJs } = require('./jsSandbox');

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

function parseSearchUrl(expr, baseUrl) {
  const raw = String(expr || '').trim();
  if (!raw) return { error: '搜索链接规则为空' };
  if (isScriptRule(raw)) return { script: extractJs(raw), raw };
  const opt = raw.match(/^(.*?)\s*,\s*(\{[\s\S]*\})\s*$/);
  let urlPart = opt ? opt[1].trim() : raw;
  let options = {};
  if (opt) { try { options = JSON.parse(opt[2]); } catch (_) {} }
  urlPart = fillTemplate(urlPart, { key: 'abc123', page: '1', 'page-1': '0' });
  if (urlPart.startsWith('/')) urlPart = new URL(urlPart, baseUrl).toString();
  if (!/^https?:\/\//i.test(urlPart)) return { error: '搜索地址不可解析' };
  return { url: urlPart, options, raw };
}

function parseExploreUrls(expr) {
  const raw = String(expr || '').trim();
  if (!raw) return [];
  if (isScriptRule(raw)) return [{ script: extractJs(raw), raw }];
  if (raw.startsWith('[')) {
    try {
      const arr = JSON.parse(raw);
      return arr.filter((x) => x && String(x.url || '').trim()).map((x) => ({ url: x.url.trim(), title: x.title || '' }));
    } catch (_) { return [{ script: null, raw, error: 'exploreUrl JSON 无法解析' }]; }
  }
  if (raw.includes('::')) {
    return raw.split(/\r?\n/).map((line) => {
      const [title, ...rest] = line.split('::');
      return { title, url: rest.join('::').trim() };
    }).filter((x) => x.url);
  }
  return [{ url: raw }];
}

/**
 * 反爬 / 风控拦截页识别（WAF 拦截页、验证码页、429 限频等）。
 * 工具不绕过反爬校验，只如实给出中文原因，并按软失败处理（不自动禁用书源）。
 */
function detectAntiCrawl(resp) {
  if (!resp) return null;
  const status = Number(resp.status || 0);
  const body = String(resp.body || '');
  if (status === 429) return { kind: 'RATE_LIMITED', reason: '站点限频（HTTP 429），请降低校验频率后重试' };
  // 正常内容页里常内嵌隐藏的验证码弹层（如 <div id="popup-captcha" style="display:none">），
  // 不能仅凭关键词误判；只有「短页面 + 无正常内容容器 + 命中拦截/验证特征」才算反爬拦截页。
  const looksLikeContent = /biginfo|searchresult|hb-list-page|id="contentsource"|class="chapters|class="y-list__item"/i.test(body);
  const strongMarker = /WAF拦截页面|请求已中断|waf-attack|访问拦截|Just a moment|Access Denied|Attention Required|robot check/i;
  const weakMarker = /captcha|人机验证|安全验证|验证码/i;
  if (body.length > 0 && body.length < 30000 && !looksLikeContent && (strongMarker.test(body) || weakMarker.test(body))) {
    return { kind: 'ANTI_CRAWL_BLOCK', reason: `站点返回反爬/风控拦截页（HTTP ${status}），工具不绕过反爬校验；请降低频率稍后重试，或改用站点公开的静态入口` };
  }
  if (status === 403) return { kind: 'HTTP_403', reason: '站点拒绝访问（HTTP 403），可能触发了反爬风控' };
  return null;
}

function pickRule(ruleObj, keys) {
  for (const k of keys) {
    if (ruleObj && String(ruleObj[k] || '').trim()) return String(ruleObj[k]);
  }
  return '';
}

function evalField(expr, html, baseUrl, stepLog, fieldName, ctx = {}) {
  if (!expr) return { value: '', status: 'skipped', events: [] };
  const start = Date.now();
  const r = evaluateRule(expr, html, baseUrl);
  if (r.needsJs) {
    const js = runJs(r.jsCode, { html, baseUrl, ...ctx });
    stepLog.push({
      field: fieldName, status: js.ok ? 'passed' : 'needs_client_test',
      errorKind: js.errorKind || 'JS_RUNTIME_REQUIRED', elapsedMs: Date.now() - start,
      events: js.events, value: js.ok ? redact(js.value).slice(0, 120) : '',
    });
    return { value: js.value, status: js.ok ? 'passed' : 'needs_client_test', events: js.events, errorKind: js.errorKind };
  }
  const status = r.hits > 0 ? 'passed' : 'failed';
  stepLog.push({
    field: fieldName, status, errorKind: status === 'failed' ? 'CSS_TOKEN_MISS' : null,
    elapsedMs: Date.now() - start, hits: r.hits, value: redact(r.value).slice(0, 120),
  });
  return { value: r.value, status, events: [] };
}

function extractFirstBook(html, baseUrl, rule, branch, stepLog) {
  const listExpr = pickRule(rule, ['bookList']);
  const sel = selectElements(listExpr, html, baseUrl);
  if (sel.needsJs) {
    const js = runJs(sel.jsCode, { html, baseUrl });
    stepLog.push({ field: `${branch}.bookList`, status: js.ok ? 'passed' : 'needs_client_test', errorKind: js.errorKind, elapsedMs: 0, events: js.events });
    return { book: null, status: js.ok ? 'passed' : 'needs_client_test', errorKind: js.errorKind, events: js.events };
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
    const rootHtml = $.html(sel.elements.eq(i));
    const $d = loadDoc(rootHtml);
    const evalRel = (expr) => {
      if (!expr) return { value: '', needsJs: false };
      const r = evaluateRule(expr, rootHtml, baseUrl, { $: $d, root: $d.root() });
      if (!r.needsJs) return { value: r.value.trim(), needsJs: false };
      // 只读 @js: 在隔离沙箱内求值；java.getElement 等映射到当前行已解析 DOM，禁网
      // 支持内联形式 tag.a.0@data-bid@js:...（r.jsPrefix 为前段选择器结果）与 @js: 前缀形式
      const prefix = r.jsPrefix !== undefined ? r.jsPrefix : String(expr).split(/@js:/i)[0].trim();
      const prior = prefix ? evaluateRule(prefix, rootHtml, baseUrl, { $: $d, root: $d.root() }).value : '';
      const js = runJs(r.jsCode, { html: rootHtml, baseUrl, result: prior });
      for (const ev of js.events || []) jsEvents.push({ field: `${branch}.js`, ...ev });
      if (!js.ok) fieldNeedsJs = true;
      return { value: (js.ok ? js.value : '').trim(), needsJs: !js.ok };
    };
    const name = evalRel(nameExpr).value.split('\n')[0] || '';
    const bookUrl = evalRel(urlExpr).value.split('\n')[0] || '';
    if (!name && !bookUrl) continue; // skip header/empty rows, like KUreader
    book = { name, bookUrl, tocUrl: tocExpr ? evalRel(tocExpr).value : '' };
    break;
  }
  stepLog.push({ field: `${branch}.bookList`, status: 'passed', hits: sel.hits, value: book ? redact(book.name).slice(0, 120) : (fieldNeedsJs ? '字段规则含 @js:，需客户端实测' : '无有效首条') });
  if (!book) {
    return { book: null, status: fieldNeedsJs ? 'needs_client_test' : 'failed', errorKind: fieldNeedsJs ? 'JS_RUNTIME_REQUIRED' : 'BOOK_FIELDS_EMPTY', events: jsEvents };
  }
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

async function checkSource(source, opts = {}) {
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

  if (s0.length) {
    addLog('S0', '契约校验失败: ' + s0.join('; '), { status: 'failed' });
    return { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', stage_matrix: stage, all_four_pass: false, kuyue_groups: [], kuyue_invalid_group_names: [], steps, log, evidence, sandbox_events: [], checked_at: startedAt, duration_ms: Date.now() - started, s0_errors: s0 };
  }
  addLog('S0', '契约校验通过（字段类型与必需规则键齐全）', { status: 'passed' });

  let entryBook = null;
  let entryBranch = null;
  let searchHtml = '';
  let discoveryHtml = '';
  let searchBase = baseUrl;
  let discoveryBase = baseUrl;

  // ---- Search branch ----
  const sp = parseSearchUrl(source.searchUrl, baseUrl);
  if (sp.error) {
    stage.search = { status: 'not_applicable', error_kind: null, latency_ms: 0, reason: sp.error };
    kuyueGroups.add('搜索链接规则为空');
    addLog('SEARCH', sp.error, { status: 'skipped' });
  } else if (sp.script) {
    stage.search = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: 'searchUrl 为 @js: 脚本，需客户端实测' };
    addLog('SEARCH', 'searchUrl 使用 @js: 脚本，工具不代跑', { status: 'needs_client_test' });
  } else {
    const t0 = Date.now();
    try {
      const resp = await httpGet(sp.url, { timeoutMs: opts.timeoutMs || 10000, headers: (sp.options && sp.options.headers) || undefined, signal: opts.signal });
      stage.search.latency_ms = Date.now() - t0;
        searchHtml = resp.body;
        searchBase = resp.finalUrl;
        evidence.push({ phase: 'SEARCH', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        addLog('SEARCH', `HTTP ${resp.status} ${resp.charset} ${resp.bytes}字节 ${resp.elapsedMs}ms · ${redactUrl(resp.url)}`, { status: resp.ok ? 'passed' : 'failed', http_status: resp.status });
        const isJsonResponse = /json/i.test(resp.contentType || '') || /^[\s]*[\[{]/.test(resp.body || '');
        const isJsonPathRule = String((source.ruleSearch || {}).bookList || '').trim().startsWith('$');
        const searchBlock = detectAntiCrawl(resp);
        if (searchBlock) {
          stage.search = { status: 'failed', error_kind: searchBlock.kind, latency_ms: stage.search.latency_ms, reason: searchBlock.reason };
          kuyueGroups.add('网站失效');
          addLog('SEARCH', `HTTP ${resp.status} · ${searchBlock.reason}`, { status: 'failed', http_status: resp.status });
        } else if (!resp.ok) {
          stage.search = { status: 'failed', error_kind: 'HTTP_' + resp.status, latency_ms: stage.search.latency_ms, reason: '搜索端点 HTTP ' + resp.status };
          kuyueGroups.add('网站失效');
        } else if (isJsonResponse && isJsonPathRule) {
          stage.search = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: stage.search.latency_ms, reason: 'JSON 接口草稿：当前 MVP 规则引擎仅支持 HTML，JSONPath 需客户端实测' };
          addLog('SEARCH', '检测到 JSON 接口响应与 JSONPath 规则，按软失败处理（不自动禁用）', { status: 'needs_client_test' });
        } else {
          const br = extractFirstBook(resp.body, resp.finalUrl, source.ruleSearch || {}, '搜索', steps);
        (br.events || []).forEach((e) => sandboxEvents.push({ phase: 'SEARCH', ...e }));
        if (br.status === 'needs_client_test') {
          stage.search = { status: 'needs_client_test', error_kind: br.errorKind || 'JS_RUNTIME_REQUIRED', latency_ms: stage.search.latency_ms, reason: '搜索列表规则含脚本，需客户端实测' };
        } else if (br.status === 'failed' || !br.book) {
          stage.search = { status: 'failed', error_kind: 'CSS_TOKEN_MISS', latency_ms: stage.search.latency_ms, reason: 'ruleSearch.bookList 未命中' };
          kuyueGroups.add('搜索失效');
          addLog('SEARCH', 'ruleSearch.bookList 未命中 → 酷阅分组「搜索失效」', { status: 'failed' });
        } else {
          stage.search = { status: 'passed', error_kind: null, latency_ms: stage.search.latency_ms, reason: `命中首条书「${redact(br.book.name)}」` };
          entryBook = br.book; entryBranch = '搜索';
          addLog('SEARCH', `命中首条书「${redact(br.book.name)}」 bookUrl=${redact(br.book.bookUrl)}`, { status: 'passed' });
        }
      }
    } catch (e) {
      if (opts.signal && opts.signal.aborted) throw e;
      stage.search = { status: 'failed', error_kind: /timeout|abort/i.test(e.message) ? 'READ_TIMEOUT' : 'UNREACHABLE', latency_ms: Date.now() - t0, reason: String(e.message).slice(0, 160) };
      kuyueGroups.add(/timeout|abort/i.test(e.message) ? '校验超时' : '网站失效');
      addLog('SEARCH', '请求失败: ' + String(e.message).slice(0, 160), { status: 'failed' });
    }
  }

  // ---- Discovery branch ----
  // 尊重书源自身的 enabledExplore 开关：关闭时跳过发现分支（不是软失败，也不是自动禁用）
  const exploreDisabled = source.enabledExplore === false;
  const eps = exploreDisabled ? [] : parseExploreUrls(source.exploreUrl);
  if (!eps.length) {
    stage.discovery = {
      status: 'not_applicable', error_kind: null, latency_ms: 0,
      reason: exploreDisabled ? '发现页已关闭（enabledExplore=false），跳过发现分支' : '无发现地址',
    };
    addLog('DISCOVERY', exploreDisabled ? 'enabledExplore=false，按书源设置跳过发现分支' : '无发现地址，跳过发现分支', { status: 'skipped' });
  } else if (eps.some((x) => x.script || x.error)) {
    stage.discovery = { status: 'needs_client_test', error_kind: 'JS_RUNTIME_REQUIRED', latency_ms: 0, reason: '发现地址含 <js>/@js: 脚本或非标准形态，需客户端实测' };
    addLog('DISCOVERY', 'exploreUrl 含脚本/非标准形态，工具不代跑', { status: 'needs_client_test' });
  } else {
    const t0 = Date.now();
    const ep = eps.find((x) => x.url) || eps[0];
    const epUrl = fillTemplate(ep.url, { key: 'abc123', page: '1', 'page-1': '0' });
    try {
      const resp = await httpGet(epUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal });
      stage.discovery.latency_ms = Date.now() - t0;
      discoveryHtml = resp.body;
      discoveryBase = resp.finalUrl;
      evidence.push({ phase: 'DISCOVERY', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
      addLog('DISCOVERY', `HTTP ${resp.status} ${resp.charset} ${resp.bytes}字节 · ${redactUrl(resp.url)}`, { status: resp.ok ? 'passed' : 'failed', http_status: resp.status });
      if (resp.ok) {
        const br = extractFirstBook(resp.body, resp.finalUrl, source.ruleExplore || {}, '发现', steps);
        (br.events || []).forEach((e) => sandboxEvents.push({ phase: 'DISCOVERY', ...e }));
        if (br.status === 'needs_client_test') {
          stage.discovery = { status: 'needs_client_test', error_kind: br.errorKind || 'JS_RUNTIME_REQUIRED', latency_ms: stage.discovery.latency_ms, reason: '发现列表规则含 @js: 脚本' };
        } else if (br.status === 'failed' || !br.book) {
          stage.discovery = { status: 'failed', error_kind: 'CSS_TOKEN_MISS', latency_ms: stage.discovery.latency_ms, reason: 'ruleExplore.bookList 未命中' };
          kuyueGroups.add('发现失效');
          addLog('DISCOVERY', 'ruleExplore.bookList 未命中 → 酷阅分组「发现失效」', { status: 'failed' });
        } else {
          stage.discovery = { status: 'passed', error_kind: null, latency_ms: stage.discovery.latency_ms, reason: `命中首条书「${redact(br.book.name)}」` };
          if (!entryBook) { entryBook = br.book; entryBranch = '发现'; }
          addLog('DISCOVERY', `命中首条书「${redact(br.book.name)}」`, { status: 'passed' });
        }
      }
    } catch (e) {
      if (opts.signal && opts.signal.aborted) throw e;
      stage.discovery = { status: 'failed', error_kind: 'UNREACHABLE', latency_ms: Date.now() - t0, reason: String(e.message).slice(0, 160) };
      kuyueGroups.add('网站失效');
      addLog('DISCOVERY', '请求失败: ' + String(e.message).slice(0, 160), { status: 'failed' });
    }
  }

  // ---- checkBook: info / toc / content ----
  if (entryBook && entryBranch) {
    const prefix = entryBranch; // 搜索 / 发现
    let book = entryBook;
    const bookUrl = entryBook.bookUrl ? new URL(entryBook.bookUrl, entryBranch === '搜索' ? searchBase : discoveryBase).toString() : '';
    let detailHtml = '';
    // 1) info (only when tocUrl blank, matching 酷阅)
    if (!book.tocUrl && bookUrl) {
      const t0 = Date.now();
      try {
        const resp = await httpGet(bookUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal });
        stage.info.latency_ms = Date.now() - t0;
        detailHtml = resp.body;
        evidence.push({ phase: 'INFO', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        const block = detectAntiCrawl(resp);
        if (block) {
          stage.info = { status: 'failed', error_kind: block.kind, latency_ms: stage.info.latency_ms, reason: block.reason };
          kuyueGroups.add('网站失效');
          addLog('INFO', `HTTP ${resp.status} · ${block.reason}`, { status: 'failed', http_status: resp.status });
        } else {
        const nameExpr = pickRule(source.ruleBookInfo || {}, ['name']);
        const info = evalField(nameExpr, resp.body, resp.finalUrl, steps, 'info.name', { result: resp.body });
        stage.info.status = info.status;
        stage.info.error_kind = info.errorKind || null;
        stage.info.reason = `ruleBookInfo.name=${info.status}${info.errorKind ? ' (' + info.errorKind + ')' : ''}`;
        (info.events || []).forEach((e) => sandboxEvents.push({ phase: 'INFO', ...e }));
        if (info.status === 'passed' && info.errorKind === 'JS_SANDBOX_NETWORK_BLOCKED') kuyueGroups.add('js失效');
        const tocExpr = pickRule(source.ruleBookInfo || {}, ['tocUrl']);
        if (tocExpr) {
          const tr = evaluateRule(tocExpr, resp.body, resp.finalUrl);
          if (tr.value) book.tocUrl = new URL(tr.value.trim().split('\n')[0], resp.finalUrl).toString();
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
    if (tocUrl && (source.bookSourceType === undefined || source.bookSourceType !== 3)) {
      const t0 = Date.now();
      try {
        const resp = await httpGet(tocUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal });
        stage.toc.latency_ms = Date.now() - t0;
        evidence.push({ phase: 'TOC', url: redactUrl(resp.url), status: resp.status, charset: resp.charset, bytes: resp.bytes, elapsedMs: resp.elapsedMs });
        const block = detectAntiCrawl(resp);
        if (block) {
          stage.toc = { status: 'failed', error_kind: block.kind, latency_ms: stage.toc.latency_ms, reason: block.reason };
          kuyueGroups.add(`${prefix}目录失效`);
          addLog('TOC', `HTTP ${resp.status} · ${block.reason}`, { status: 'failed', http_status: resp.status });
        } else {
        const expr = pickRule(source.ruleToc || {}, ['chapterList']);
        const tr = evaluateRule(expr, resp.body, resp.finalUrl);
        const chapters = tr.value ? tr.value.split('\n').map((x) => x.trim()).filter(Boolean) : [];
        // volume filtering: title starts with url (酷阅 isVolume && url.startsWith(title))
        const filtered = chapters.filter((c) => !(c.includes('http') && c.indexOf('http') === 0));
        const picked = filtered.slice(0, 2);
        if (picked.length) {
          stage.toc = { status: 'passed', error_kind: null, latency_ms: stage.toc.latency_ms, reason: `解析出 ${filtered.length} 章，取前 ${picked.length} 章` };
          steps.push({ field: 'toc.chapterList', status: 'passed', hits: filtered.length, value: picked.map((x) => redact(x).slice(0, 60)).join(' | ') });
          addLog('TOC', `HTTP ${resp.status} · chapterList 命中 ${filtered.length} 章 → ${picked.map((x) => redact(x).slice(0, 40)).join(' | ')}`, { status: 'passed' });
          // 3) content: first chapter page (URL from chapter list or toc page)
          const $toc = require('./rules').cheerio.load(resp.body);
          const firstRow = $toc('tr[itemprop~=chapter]').first();
          let firstLink = firstRow.find('a[href]').first();
          let firstHref = firstLink.attr('href') || '';
          let firstTitle = firstRow.text().trim();
          const chapterExpr = pickRule(source.ruleToc || {}, ['chapterUrl']);
          // 通用回退：非 tr[itemprop~=chapter] 的站点从 ruleToc.chapterUrl 或章节列表 CSS 提取首章链接
          if (!firstHref) {
            const declarative = chapterExpr.split(/<js>|@js:/i)[0].trim().replace(/^@css:/i, '');
            // 优先在「首章元素」内应用 chapterUrl 规则（与 Legado 逐章求值语义一致），避免误取页面首个 <a>
            if (declarative && !isScriptRule(chapterExpr)) {
              const listSel = selectElements(expr, resp.body, resp.finalUrl, { $: $toc });
              if (listSel.elements && listSel.elements.length) {
                const firstEl = listSel.elements.eq(0);
                const valIn = evaluateRule(declarative, $toc.html(firstEl), resp.finalUrl).value;
                firstHref = String(valIn || '').split('\n').map((x) => x.trim()).find((x) => /^(\/\/|https?:\/\/|\/)/.test(x)) || '';
                if (firstHref) firstTitle = firstEl.text().trim();
              }
              if (!firstHref) {
                const val = evaluateRule(declarative, resp.body, resp.finalUrl).value;
                firstHref = val.split('\n').map((x) => x.trim()).find((x) => /^(\/\/|https?:\/\/|\/)/.test(x)) || '';
              }
            }
            if (!firstHref) {
              const css = String(expr).replace(/^@css:/i, '').replace(/:(lt|eq|gt|first|last)\([^)]*\)/g, '').trim();
              const $first = css ? $toc(css).first() : $toc();
              firstLink = $first.find('a[href]').first();
              if (!firstLink.length) firstLink = $first.is('a[href]') ? $first : $toc('a[href*="chapter"]').first();
              firstHref = firstLink.attr('href') || '';
              firstTitle = firstLink.text().trim();
            }
          }
          let chapterUrl = '';
          const jsSuffix = chapterExpr.match(/<js>([\s\S]*?)<\/js>/i) || chapterExpr.match(/@js:([\s\S]*)$/i);
          if (jsSuffix && firstHref) {
            const js = runJs(jsSuffix[1], {
              html: resp.body, baseUrl: resp.finalUrl, result: firstHref,
              vars: { chapter: { title: firstTitle, name: firstTitle } },
            });
            (js.events || []).forEach((e) => sandboxEvents.push({ phase: 'TOC', ...e }));
            if (js.ok && /^https?:\/\//i.test(js.value)) chapterUrl = js.value.trim();
          }
          if (!chapterUrl && firstHref && !/[\s+"]/.test(firstHref)) chapterUrl = new URL(firstHref, resp.finalUrl).toString();
          if (!chapterUrl) chapterUrl = tocUrl;
          const t1 = Date.now();
          try {
            const cr = await httpGet(chapterUrl, { timeoutMs: opts.timeoutMs || 10000, signal: opts.signal });
            stage.content.latency_ms = Date.now() - t1;
            evidence.push({ phase: 'CONTENT', url: redactUrl(cr.url), status: cr.status, charset: cr.charset, bytes: cr.bytes, elapsedMs: cr.elapsedMs });
            const block = detectAntiCrawl(cr);
            if (block) {
              stage.content = { status: 'failed', error_kind: block.kind, latency_ms: stage.content.latency_ms, reason: block.reason };
              kuyueGroups.add(`${prefix}正文失效`);
              addLog('CONTENT', `HTTP ${cr.status} · ${block.reason}`, { status: 'failed', http_status: cr.status });
            } else {
            const contentExpr = pickRule(source.ruleContent || {}, ['content']);
            const crr = evaluateRule(contentExpr, cr.body, cr.finalUrl);
            if (crr.needsJs) {
              const js = runJs(crr.jsCode, { html: cr.body, baseUrl: cr.finalUrl });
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

  const allFourPass = (stage.search.status === 'passed' || stage.discovery.status === 'passed')
    && stage.info.status === 'passed' && stage.toc.status === 'passed' && stage.content.status === 'passed';

  // authoritative verdict (diagnostic groups never affect this)
  const soft = ['needs_client_test', 'timeout', 'auth_required', 'unknown'];
  let verdict = 'valid';
  let disposition = 'ENABLE';
  let errorKind = null;
  if ([stage.search, stage.discovery, stage.info, stage.toc, stage.content].some((x) => x.status === 'needs_client_test')) {
    verdict = 'needs_client_test'; disposition = 'REVIEW'; errorKind = 'JS_RUNTIME_REQUIRED';
  } else if (allFourPass) {
    verdict = 'valid'; disposition = 'ENABLE';
  } else if (stage.search.status === 'failed' && stage.discovery.status === 'failed') {
    verdict = 'rule_mismatch'; disposition = 'QUARANTINE'; errorKind = 'CSS_TOKEN_MISS';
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
    steps, log, evidence,
    checked_at: startedAt, duration_ms: Date.now() - started,
  };
}

module.exports = { checkSource, validateS0, parseSearchUrl, parseExploreUrls, redact, redactUrl, failedStages, STAGE_LABELS };
