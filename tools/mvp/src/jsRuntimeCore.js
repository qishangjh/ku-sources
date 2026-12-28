'use strict';
/**
 * JS 规则执行核心：保留原有 Legado 脚本求值语义，不负责进程隔离。
 * 生产路径由 sandboxWorker.js 在独立低权限进程中调用本模块；
 * 本模块只负责 node:vm 上下文构造与受控 API 注入（网络统一走 syncHttp）。
 */
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { cheerio, evaluateRule } = require('./rules');
const { evalSimpleJsonPath, looksLikeJsonPathRule } = require('./jsonPath');

const TIMEOUT_MS = 3000;
const DEFAULT_PROBE_TIMEOUT_MS = 8000;
const DEFAULT_MAX_REQUESTS = 8;
const NET_MARKERS = /Jsoup\.connect|java\.net|OkHttp|fetch\s*\(|XMLHttpRequest|HttpClient|java\.ajax\s*\(|java\.post\s*\(|java\.get\s*\(\s*["'`]https?:/i;
const UNCONTROLLED_NET_RE = /java\.net\.|OkHttp|new\s+XMLHttpRequest|HttpClient|(?<![\w.])fetch\s*\(/i;

/** Legado(Rhino) 允许 `[a,b]=>...` 这类无括号解构箭头参数，标准 JS 需加括号。 */
function normalizeScriptSyntax(code) {
  return String(code || '')
    .replace(/(\b(?:map|forEach|filter|reduce|some|every|find|flatMap|sort)\s*\(\s*)(\[[A-Za-z_$][\w\s,$]*\])\s*=>/g, '$1($2) =>')
    .replace(/(^|[=,:;{]\s*)(\[[A-Za-z_$][\w\s,$]*\])\s*=>/gm, '$1($2) =>');
}
const OUTPUT_NAMES = [
  'result', 'tocurl', 'tocUrl', 'bookurl', 'bookUrl', 'chapterUrl', 'chapterurl',
  'ChapterName', 'chaptername', 'ChapterInfo', 'chapterinfo', 'Content', 'content',
  'Json', 'json', 'url', 'Url', 'output', 'out',
];

let iconv = null;
try { iconv = require('iconv-lite'); } catch (_) { /* 可选：仅 gbk 编码需要 */ }

function redactText(text) {
  return String(text ?? '').replace(/(github_pat_[A-Za-z0-9_]{10,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:token|key|sign|password|secret)=[^&\s"']+)/gi, '[REDACTED]');
}

function makeJsoupElements($, selection, depth = 0) {
  const nodes = (selection && typeof selection.toArray === 'function') ? selection.toArray() : [];
  const el = {
    length: nodes.length,
    size: () => nodes.length,
    text: () => $(nodes).text(),
    html: () => $(nodes).html() || '',
    outerHtml: () => nodes.map((n) => $.html(n)).join(''),
    attr: (name) => $(nodes).first().attr(String(name).toLowerCase()) || '',
    first: () => makeJsoupElements($, $(nodes).first()),
    eq: (i) => makeJsoupElements($, $(nodes).eq(i)),
    get: (i) => makeJsoupElements($, $(nodes).eq(i)),
    select: (css) => makeJsoupElements($, $(nodes).find(String(css || ''))),
    is: (css) => $(nodes).first().is(String(css || '')),
    forEach: (fn) => { for (let i = 0; i < nodes.length; i++) fn(makeJsoupElements($, $(nodes).eq(i), 1), i); },
    each: (fn) => { for (let i = 0; i < nodes.length; i++) fn(i, makeJsoupElements($, $(nodes).eq(i), 1)); },
    [Symbol.iterator]: function* () { for (let i = 0; i < nodes.length; i++) yield makeJsoupElements($, $(nodes).eq(i), 1); },
  };
  // 仅第一层提供数值索引（Jsoup 的 a[i].text()），避免单节点集合自引用导致栈溢出
  if (depth === 0) {
    for (let i = 0; i < nodes.length; i++) el[i] = makeJsoupElements($, $(nodes).eq(i), depth + 1);
  }
  return el;
}

function pickOutput(captured, input, code, hints) {
  const assigned = (name) => new RegExp(`(?:^|[^\\w.$])${name}\\s*=(?!=)`, 'i').test(String(code || ''));
  const priority = [];
  // 脚本显式给 result 赋值时 result 优先；否则按本阶段期望的输出变量取值
  if (assigned('result')) priority.push('result');
  for (const h of hints || []) if (!priority.includes(h)) priority.push(h);
  if (!priority.includes('result')) priority.push('result');
  for (const n of OUTPUT_NAMES) if (!priority.includes(n)) priority.push(n);
  for (const name of priority) {
    const v = captured[name];
    if (v === undefined || v === null) continue;
    const s = (typeof v === 'object') ? JSON.stringify(v) : String(v);
    if (s.trim()) return s;
  }
  return input === undefined || input === null ? '' : String(input);
}

/** Legado 脚本允许把最后一个表达式作为返回值（如 `JSON.stringify(sort)`），转为 result 赋值。 */
function splitTrailingExpr(code) {
  if (/\breturn\b/.test(String(code || ''))) return null;
  const lines = String(code || '').split('\n');
  let end = lines.length - 1;
  while (end >= 0 && (!lines[end].trim() || /^\s*(\/\/|\/\*|\*)/.test(lines[end]))) end--;
  if (end < 0) return null;
  const last = lines[end].trim().replace(/;\s*$/, '');
  const semi = last.lastIndexOf(';');
  const expr = (semi >= 0 ? last.slice(semi + 1) : last).trim();
  if (!expr) return null;
  if (/^(var|let|const|if|for|while|switch|function|class|throw|do|else|break|continue)\b/.test(expr)) return null;
  if (/(^|[^=!<>])=([^=]|$)/.test(expr)) return null;
  if (/^(java\.(log|toast|put|putCookie|removeCookie)|console\.)/.test(expr)) return null;
  try { new vm.Script(`(${expr})`); } catch (_) { return null; }
  const prefix = lines.slice(0, end).join('\n') + (semi >= 0 ? '\n' + last.slice(0, semi + 1) : '');
  return { prefix, expr };
}

function runJsCore(rawCode, ctx = {}) {
  const code = normalizeScriptSyntax(rawCode);
  const html = ctx.html || '';
  const baseUrl = ctx.baseUrl || '';
  const resultInput = ctx.result !== undefined ? ctx.result : '';
  const events = [];
  const probe = ctx.scriptProbe === true && typeof ctx.syncHttp === 'function';
  const $ = cheerio.load(html, { xml: { decodeEntities: false } });
  const trimmed = String(code || '').trim();

  const resolve = (selector) => {
    const clean = String(selector || '').replace(/^@@/, '').trim();
    return evaluateRule(clean, html, baseUrl, {});
  };
  const cleanSelector = (selector) => String(selector || '').replace(/^@@/, '').trim();
  const attrOf = (selector, name) => resolve(`${cleanSelector(selector)}@attr(${String(name || '').trim()})`).value;

  const java = {
    getElement(selector) {
      const r = resolve(selector);
      return {
        text: () => r.value,
        html: () => java.getHtml(selector),
        attr: (name) => attrOf(selector, name),
        absUrl: (name) => {
          const raw = attrOf(selector, name);
          if (!raw) return '';
          try { return new URL(raw, baseUrl).toString(); } catch (_) { return raw; }
        },
        toString: () => r.value,
        value: r.value,
      };
    },
    getAllElement(selector) {
      const r = resolve(selector);
      return String(r.value || '').split('\n').filter(Boolean).map((text) => ({ text: () => text, toString: () => text }));
    },
    getString(selector) {
      const s = String(selector || '').trim();
      if (probe && looksLikeJsonPathRule(s) && (ctx.json || lastJson)) {
        const r = evalSimpleJsonPath(ctx.json || lastJson, s);
        return r.ok && r.value !== undefined && r.value !== null
          ? (typeof r.value === 'object' ? JSON.stringify(r.value) : String(r.value)) : '';
      }
      return resolve(s).value;
    },
    getHtml(selector) {
      const clean = cleanSelector(selector);
      return resolve(`${clean}@html`).value || $.html(clean) || '';
    },
    getUrl() { return baseUrl; },
    log(...args) { events.push({ kind: 'log', message: redactText(args.map((a) => String(a)).slice(0, 200).join(' ')) }); },
    toast(...args) { java.log(...args); },
  };

  if (!probe) {
    const sandbox = {
      result: resultInput,
      baseUrl,
      java,
      ...(ctx.vars || {}),
      String, Number, Boolean, Array, Object, Math, JSON, RegExp, Date, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
    };
    if (NET_MARKERS.test(code)) {
      events.push({ kind: 'sandbox_blocked', reason: '脚本含联网/危险 API（如 Jsoup.connect），沙箱拒绝执行；记为酷阅 js失效 诊断' });
      return { ok: false, value: '', events, errorKind: 'JS_SANDBOX_NETWORK_BLOCKED' };
    }
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
    try {
      let script = null;
      if (trimmed && !/\breturn\b/.test(trimmed)) {
        try { script = new vm.Script(`(function(){ return (${trimmed}); })()`, { timeout: TIMEOUT_MS }); }
        catch (_) { script = null; }
      }
      if (!script) {
        script = new vm.Script(`(function(){ ${code}\n; return typeof result === 'undefined' ? '' : result; })()`, { timeout: TIMEOUT_MS });
      }
      const value = script.runInContext(context, { timeout: TIMEOUT_MS });
      return { ok: true, value: value === undefined || value === null ? '' : String(value), events, errorKind: null };
    } catch (e) {
      events.push({ kind: 'sandbox_error', reason: String(e.message || e).slice(0, 200) });
      const isTimeout = Boolean(e && (e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out|执行超时/i.test(String(e.message || ''))));
      return { ok: false, value: '', events, errorKind: isTimeout ? 'JS_SANDBOX_TIMEOUT' : 'JS_SANDBOX_ERROR' };
    }
  }

  // ---- 脚本实测模式：受控 Legado 运行时 ----
  const started = Date.now();
  const timeoutMs = Math.min(15000, Math.max(1000, Number(ctx.timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS));
  const maxRequests = Math.min(20, Math.max(1, Number(ctx.maxRequests) || DEFAULT_MAX_REQUESTS));
  let requestCount = 0;
  let lastResponse = '';
  let lastJson = null;
  // 同一条书源的多次脚本调用共享 java.put/java.get 状态（如 searchUrl 存 key，bookList 再读取）
  const store = ctx.sharedVars || Object.create(null);
  const cookies = new Map();
  const cacheStore = new Map();
  const sourceObj = {
    key: baseUrl,
    bookSourceUrl: baseUrl,
    ...(ctx.source || {}),
    getBook: () => ctx.book || {},
    getString: (name) => String(store[String(name)] ?? ctx.vars?.[String(name)] ?? ''),
    get: (name) => store[String(name)] ?? ctx.vars?.[String(name)] ?? '',
  };
  if (!sourceObj.bookSourceUrl) sourceObj.bookSourceUrl = baseUrl;
  if (!sourceObj.key) sourceObj.key = baseUrl;

  const parseJson = (body) => { try { return JSON.parse(body); } catch (_) { return null; } };
  if (ctx.json) lastJson = ctx.json;
  else if (html && /^[\s]*[\[{]/.test(html)) lastJson = parseJson(html);

  const ajax = (rawUrl, options = {}) => {
    if (Date.now() - started > timeoutMs) {
      const e = new Error('脚本实测总耗时超限');
      e.probeErrorKind = 'JS_PROBE_TIMEOUT';
      throw e;
    }
    if (requestCount >= maxRequests) {
      const e = new Error(`脚本请求次数超限（上限 ${maxRequests} 次）`);
      e.probeErrorKind = 'JS_PROBE_REQUEST_LIMIT';
      throw e;
    }
    let url = String(rawUrl || '').trim();
    let opts = {};
    if (typeof options === 'string') { try { opts = JSON.parse(options); } catch (_) {} }
    else if (options && typeof options === 'object') opts = options;
    // 支持 "url,{\"headers\":...}" 合并写法（Legado searchUrl 常见）
    const optMatch = url.match(/^(.*?)\s*,\s*(\{[\s\S]*\})\s*$/);
    if (optMatch) {
      url = optMatch[1].trim();
      try { opts = { ...JSON.parse(optMatch[2]), ...opts }; } catch (_) {}
    }
    if (!/^https?:\/\//i.test(url)) {
      try { url = new URL(url, baseUrl).toString(); } catch (_) { /* 交给 syncHttp 报错 */ }
    }
    requestCount++;
    const resp = ctx.syncHttp({
      url, method: opts.method || 'GET', body: opts.body,
      headers: opts.headers || undefined, timeoutMs: Math.min(timeoutMs, 6000),
      allowPrivate: ctx.allowPrivate === true,
    }) || {};
    events.push({
      kind: 'script_http', url: redactText(url), status: Number(resp.status || 0),
      ok: !!resp.ok, error: resp.error ? redactText(resp.error).slice(0, 160) : '',
    });
    if (!resp.ok) {
      const e = new Error(`java.ajax 请求失败: ${resp.error || 'HTTP ' + resp.status}`);
      e.probeErrorKind = 'JS_PROBE_NETWORK_ERROR';
      throw e;
    }
    lastResponse = String(resp.body || '');
    const parsed = parseJson(lastResponse);
    if (parsed) lastJson = parsed;
    return lastResponse;
  };

  const javaProbe = {
    ...java,
    ajax,
    get(arg, second) {
      const s = String(arg || '').trim();
      // Legado 中 java.get("varName") 读变量，java.get("https://...") 发 GET 请求
      if (/^https?:\/\//i.test(s)) return ajax(s, second || {});
      return store[s] ?? ctx.vars?.[s] ?? '';
    },
    post(url, body, options = {}) {
      return ajax(url, typeof options === 'string' ? options : { ...options, method: 'POST', body });
    },
    put(name, value) { store[String(name)] = value; return value; },
    getCookie(url) { return cookies.get(originOf(url)) || ''; },
    putCookie(url, cookie) { cookies.set(originOf(url), String(cookie || '')); },
    removeCookie(url) { cookies.delete(originOf(url)); },
    encodeURI(str, charset) {
      const s = String(str ?? '');
      if (charset && iconv && /^(gbk|gb2312|gb18030|big5|utf-16)/i.test(charset)) {
        try {
          const buf = iconv.encode(s, charset);
          return [...buf].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
        } catch (_) { /* 回退 UTF-8 */ }
      }
      return encodeURIComponent(s);
    },
    decodeURI(str) { try { return decodeURIComponent(String(str ?? '')); } catch (_) { return String(str ?? ''); } },
    base64Decode(s) { try { return Buffer.from(String(s ?? ''), 'base64').toString('utf-8'); } catch (_) { return ''; } },
    base64Encode(s) { return Buffer.from(String(s ?? ''), 'utf-8').toString('base64'); },
    md5Encode(s) { return crypto.createHash('md5').update(String(s ?? '')).digest('hex'); },
    sha256(s) { return crypto.createHash('sha256').update(String(s ?? '')).digest('hex'); },
  };

  const sandbox = {
    result: resultInput,
    baseUrl,
    java: javaProbe,
    key: ctx.key !== undefined ? ctx.key : '',
    page: ctx.page !== undefined ? ctx.page : 1,
    source: sourceObj,
    cookie: {
      removeCookie: (url) => javaProbe.removeCookie(url),
      getCookie: (url) => javaProbe.getCookie(url),
      setCookie: (url, c) => javaProbe.putCookie(url, c),
    },
    cache: {
      get: (k) => cacheStore.get(String(k)),
      put: (k, v) => cacheStore.set(String(k), v),
      remove: (k) => cacheStore.delete(String(k)),
      clear: () => cacheStore.clear(),
    },
    org: {
      jsoup: {
        Jsoup: {
          parse: (input) => {
            const doc = cheerio.load(String(input ?? lastResponse ?? ''), { xml: { decodeEntities: false } });
            return {
              select: (css) => makeJsoupElements(doc, doc(String(css || ''))),
              text: () => doc.root().text(),
              html: () => doc.html() || '',
            };
          },
          connect: (url) => ({ get: () => ajax(url, { method: 'GET' }), post: () => ajax(url, { method: 'POST' }) }),
        },
      },
    },
    Buffer,
    ...(ctx.vars || {}),
    String, Number, Boolean, Array, Object, Math, JSON, RegExp, Date, parseInt, parseFloat, isNaN, encodeURI, decodeURI, encodeURIComponent, decodeURIComponent,
  };
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  const captureSrc = `;({ ${OUTPUT_NAMES.map((n) => `${n}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(', ')} })`;

  try {
    if (UNCONTROLLED_NET_RE.test(code)) {
      events.push({ kind: 'sandbox_blocked', reason: '脚本含未受控联网 API，拒绝执行；记为需客户端实测' });
      return { ok: false, value: '', events, errorKind: 'JS_SANDBOX_NETWORK_BLOCKED' };
    }
    // 表达式型脚本（含 IIFE `(function(){...})()`）：直接取表达式结果
    let script = null;
    let expressionMode = false;
    const noSemi = trimmed.replace(/;\s*$/, '');
    const isIife = /^\(\s*function\b[\s\S]*\)\s*\(\s*\)$/.test(noSemi);
    if (noSemi && (isIife || !/\breturn\b/.test(noSemi))) {
      try {
        script = new vm.Script(`(function(){ return (${noSemi}); })()`, { timeout: timeoutMs });
        expressionMode = true;
      } catch (_) { script = null; }
    }
    if (!script) {
      const trailing = splitTrailingExpr(code);
      const body = trailing
        ? `${trailing.prefix}\nresult = (${trailing.expr});\n${captureSrc}`
        : (/\breturn\b/.test(trimmed)
          ? `(function(){ ${code}\n; return ${captureSrc}; })()`
          : `${code}\n${captureSrc}`);
      script = new vm.Script(body, { timeout: timeoutMs });
    }
    const out = script.runInContext(context, { timeout: timeoutMs });
    const value = expressionMode ? out : pickOutput(out || {}, resultInput, code, ctx.outputHints);
    events.push({ kind: 'script_probe', requests: requestCount, elapsedMs: Date.now() - started, output: redactText(value).slice(0, 120) });
    return { ok: true, value: value === undefined || value === null ? '' : String(value), events, errorKind: null, sharedVars: { ...store } };
  } catch (e) {
    events.push({ kind: 'sandbox_error', reason: String(e.message || e).slice(0, 200) });
    // vm 超时（POSIX 下还可能被 ulimit/CPU 限额提前终止）统一归为 JS_SANDBOX_TIMEOUT，跨平台语义一致
    const isTimeout = Boolean(e && (e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out|执行超时/i.test(String(e.message || ''))));
    return { ok: false, value: '', events, errorKind: e.probeErrorKind || (isTimeout ? 'JS_SANDBOX_TIMEOUT' : 'JS_SANDBOX_ERROR'), sharedVars: { ...store } };
  }
}

function originOf(url) {
  try { return new URL(String(url)).origin; } catch (_) { return String(url || ''); }
}

/** 创建脚本实测用的同步 HTTP 执行器（独立 worker 进程，payload 走 stdin，最小环境变量）。 */
function makeSyncHttp(workerPath = path.join(__dirname, 'scriptHttpWorker.js')) {
  return (opts = {}) => {
    try {
      const out = execFileSync(process.execPath, [workerPath], {
        input: JSON.stringify(opts || {}),
        encoding: 'utf-8',
        timeout: Math.min(15000, (Number(opts.timeoutMs) || 6000) + 2500),
        maxBuffer: 4 * 1024 * 1024,
        // 权限模型父进程启动的子进程需显式声明 --permission，否则 NODE_OPTIONS 继承会报 ERR_MISSING_OPTION
        env: (() => {
          const nodeOptions = `--permission --allow-fs-read=${path.dirname(process.execPath)} --allow-fs-read=${path.resolve(__dirname, '..')}`;
          if (process.platform !== 'win32') return { PATH: '/usr/bin:/bin', NODE_OPTIONS: nodeOptions };
          // Windows 子进程需要 SystemRoot 等系统变量才能加载运行库；仍不继承凭据等其它宿主变量
          const env = { PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || 'C:\\Windows', NODE_OPTIONS: nodeOptions };
          for (const k of ['SystemDrive', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT']) if (process.env[k]) env[k] = process.env[k];
          return env;
        })(),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return JSON.parse(String(out || '{}'));
    } catch (e) {
      return { ok: false, status: 0, body: '', error: String(e.message || e).slice(0, 200) };
    }
  };
}

module.exports = { runJsCore, makeSyncHttp, TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_MAX_REQUESTS, redactText, normalizeScriptSyntax };
