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
const { cheerio, evaluateRule, isScriptRule, selectElements, applyChain, applyOp, stripReplace, applyReplace } = require('./rules');
const { evalSimpleJsonPath, looksLikeJsonPathRule } = require('./jsonPath');
const { CHAR_MAP, PHRASE_MAP } = require('./t2sMap');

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

/**
 * 编译产物缓存（仅不可变 vm.Script，键为 jsLib 内容 SHA-256）。
 * 绝不缓存上下文/全局变量/共享状态：每次执行都用全新 vm.createContext。
 */
const JS_LIB_CACHE = new Map();
const JS_LIB_CACHE_MAX = 16;
function compileJsLibScript(src, timeoutMs) {
  const key = crypto.createHash('sha256').update(src).digest('hex');
  let script = JS_LIB_CACHE.get(key);
  if (!script) {
    script = new vm.Script(src, { timeout: timeoutMs });
    if (JS_LIB_CACHE.size >= JS_LIB_CACHE_MAX) JS_LIB_CACHE.delete(JS_LIB_CACHE.keys().next().value);
    JS_LIB_CACHE.set(key, script);
  }
  return script;
}

/**
 * 依据酷阅 SharedJsScope.kt / BaseSourceExtensions.kt 语义加载 jsLib：
 *  - jsLib 为 JS 源码时整体求值；为 JSON 对象时仅 eval 绝对 URL 值（对齐酷阅 SharedJsScope，非 URL 值忽略）
 *  - URL 拉取经统一请求计数/累计超时/限额检查（与 java.ajax 一致），不绕过沙箱预算
 *  - 与规则脚本同一受控上下文执行，使公共函数/变量与 `this.java` 对后续规则可见
 *  - 阶段错误单列 JS_LIB_SYNTAX_ERROR / JS_LIB_ERROR，不吞错、不静默截断
 */
function evalJsLib(jsLib, context, timeoutMs, events, opts = {}) {
  if (jsLib === undefined || jsLib === null) return { ok: true };
  let src = String(jsLib);
  if (!src.trim()) return { ok: true };
  const trimmed = src.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    let obj = null;
    try { obj = JSON.parse(trimmed); } catch (_) { /* JS 对象字面量，按源码处理 */ }
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const parts = [];
      try {
        for (const [name, value] of Object.entries(obj)) {
          const val = String(value ?? '').trim();
          if (!/^https?:\/\//i.test(val)) continue; // 酷阅 SharedJsScope：JSON 形式只 eval 绝对 URL 值
          if (!opts.probe || typeof opts.budgetedFetch !== 'function') {
            events.push({ kind: 'js_lib_error', stage: 'jsLib', api: 'jsLib:' + redactText(name), reason: 'jsLib 外部 URL 需开启脚本实测后经统一安全网络出口加载' });
            return { ok: false, errorKind: 'JS_LIB_URL_UNSUPPORTED' };
          }
          const resp = opts.budgetedFetch(val) || {};
          if (!resp.ok) {
            events.push({ kind: 'js_lib_error', stage: 'jsLib', api: 'jsLib:' + redactText(name), reason: redactText(resp.error || ('HTTP ' + resp.status)).slice(0, 160) });
            return { ok: false, errorKind: 'JS_LIB_URL_FETCH_FAILED' };
          }
          parts.push(String(resp.body || ''));
        }
      } catch (e) {
        if (e && e.probeErrorKind) return { ok: false, errorKind: e.probeErrorKind };
        events.push({ kind: 'js_lib_error', stage: 'jsLib', reason: redactText(String(e.message || e)).slice(0, 160) });
        return { ok: false, errorKind: 'JS_LIB_ERROR' };
      }
      src = parts.join('\n');
    }
  }
  if (!src.trim()) return { ok: true };
  try {
    const script = compileJsLibScript(src, timeoutMs);
    script.runInContext(context, { timeout: timeoutMs });
    events.push({ kind: 'js_lib_loaded', stage: 'jsLib', bytes: Buffer.byteLength(src) });
    return { ok: true };
  } catch (e) {
    const msg = String(e.message || e).slice(0, 200);
    const syntax = /SyntaxError|Unexpected\b|Invalid or unexpected/i.test(msg);
    events.push({ kind: 'js_lib_error', stage: 'jsLib', reason: redactText(msg) });
    return { ok: false, errorKind: syntax ? 'JS_LIB_SYNTAX_ERROR' : 'JS_LIB_ERROR' };
  }
}

/**
 * 为 JS 数组附加 Java List/Collection 语义（size/get/toArray/isEmpty/...），
 * 方法设为不可枚举以保持 JSON.stringify / 数组迭代语义不变。
 */
function makeJavaList(items = [], extra = {}) {
  const arr = Array.from(items);
  const methods = {
    size: () => arr.length,
    get: (i) => {
      const n = Number(i);
      if (!Number.isFinite(n)) return undefined;
      const idx = n < 0 ? arr.length + Math.trunc(n) : Math.trunc(n);
      return arr[idx];
    },
    toArray: () => arr.slice(),
    isEmpty: () => arr.length === 0,
    contains: (x) => arr.includes(x),
    add: (x) => { arr.push(x); return true; },
    clear: () => { arr.length = 0; },
    ...extra,
  };
  for (const [k, v] of Object.entries(methods)) {
    Object.defineProperty(arr, k, { value: v, enumerable: false, writable: true, configurable: true });
  }
  return arr;
}

/** 同一值同时支持属性读取与函数调用（酷阅 StrResponse 的 body/code/url 兼容写法）。 */
function makeCallableValue(value, name) {
  const fn = () => value;
  fn.toString = () => String(value);
  fn.valueOf = () => value;
  Object.defineProperty(fn, 'name', { value: name, configurable: true });
  return fn;
}

/** 对齐酷阅 StrResponse.kt：body/url/code 兼容属性与方法，并补 raw()/callTime()/headers()/isSuccessful()。 */
function makeStrResponse(meta = {}) {
  const body = String(meta.body ?? '');
  const url = String(meta.url ?? '');
  const code = Number(meta.status || 0);
  const ok = Boolean(meta.ok);
  const elapsedMs = Number(meta.elapsedMs || 0);
  const headers = meta.headers && typeof meta.headers === 'object' ? meta.headers : {};
  const raw = {
    code: makeCallableValue(code, 'code'),
    url: makeCallableValue(url, 'url'),
    body: makeCallableValue(body, 'body'),
    message: makeCallableValue(meta.error || '', 'message'),
    isSuccessful: () => ok,
    callTime: () => elapsedMs,
    headers: () => ({ ...headers, get: (k) => headers[String(k).toLowerCase()] ?? headers[String(k)] ?? '' }),
    toString: () => body,
  };
  return {
    body: makeCallableValue(body, 'body'),
    url: makeCallableValue(url, 'url'),
    code: makeCallableValue(code, 'code'),
    status: code,
    ok,
    error: String(meta.error || ''),
    callTime: () => elapsedMs,
    raw: () => raw,
    headers: () => ({ ...headers, get: (k) => headers[String(k).toLowerCase()] ?? headers[String(k)] ?? '' }),
    isSuccessful: () => ok,
    toString: () => body,
  };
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

/** Jsoup Elements 集合：既是 JS 数组（length/索引/map/filter/迭代），也支持集合级 text()/attr()/select() 与 Java List 方法。 */
function makeElementList($, selection) {
  const nodes = (selection && typeof selection.toArray === 'function') ? selection.toArray() : [];
  const wrap = (n) => makeJsoupElements($, $(n));
  const coll = makeJsoupElements($, selection);
  const list = makeJavaList(nodes.map(wrap), {
    toArray: () => nodes.map(wrap),
    get: (i) => {
      const n = Number(i);
      if (!Number.isFinite(n)) return undefined;
      const idx = n < 0 ? nodes.length + Math.trunc(n) : Math.trunc(n);
      return idx >= 0 && idx < nodes.length ? wrap(nodes[idx]) : coll.eq(-1);
    },
  });
  for (const k of ['text', 'html', 'outerHtml', 'attr', 'select', 'first', 'eq', 'is', 'each']) {
    if (typeof coll[k] === 'function' && typeof list[k] !== 'function') {
      Object.defineProperty(list, k, { value: coll[k], enumerable: false, writable: true, configurable: true });
    }
  }
  return list;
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

/** 判断表达式是否含顶层赋值（忽略字符串、模板串、括号内与 ==/!=/<=/>=/=>）。 */
function hasTopLevelAssignment(expr) {
  const s = String(expr || '');
  let quote = null;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; continue; }
    if (depth === 0 && ch === '=') {
      const prev = s[i - 1] || '';
      const next = s[i + 1] || '';
      if (next === '=' || next === '>') continue;
      if ('=!<>'.includes(prev)) continue;
      return true;
    }
  }
  return false;
}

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
  // 赋值检测：顶层（字符串/括号外）赋值才视为语句；箭头函数 `=>`、比较运算与字符串里的 `=` 不算
  if (hasTopLevelAssignment(expr)) return null;
  if (/^(java\.(log|toast|put|putCookie|removeCookie)|console\.)/.test(expr)) return null;
  try { new vm.Script(`(${expr})`); } catch (_) { return null; }
  const prefix = lines.slice(0, end).join('\n') + (semi >= 0 ? '\n' + last.slice(0, semi + 1) : '');
  return { prefix, expr };
}

const PHRASE_MAX_LEN = Math.max(...Object.keys(PHRASE_MAP).map((k) => k.length));
/** 繁→简：OpenCC TSPhrases 最长优先匹配 + TSCharacters 逐字映射（Apache-2.0，见 t2sMap.js）。 */
function t2sConvert(text) {
  const s = String(text ?? '');
  let out = '';
  for (let i = 0; i < s.length;) {
    let matched = false;
    for (let len = Math.min(PHRASE_MAX_LEN, s.length - i); len >= 2; len--) {
      const frag = s.slice(i, i + len);
      if (PHRASE_MAP[frag] !== undefined) { out += PHRASE_MAP[frag]; i += len; matched = true; break; }
    }
    if (!matched) {
      const ch = s[i];
      out += CHAR_MAP[ch] !== undefined ? CHAR_MAP[ch] : ch;
      i++;
    }
  }
  return out;
}

/** 对齐酷阅 AppConst.dateFormat="yyyy/MM/dd HH:mm" 与 JsExtensions.timeFormatUTC。 */
function javaTimeFormat(time, pattern, utcOffsetHours) {
  const ms = Number(time);
  if (!Number.isFinite(ms)) return '';
  const fmt = typeof pattern === 'string' && pattern.trim() ? pattern : 'yyyy/MM/dd HH:mm';
  const date = new Date(ms);
  const useUtc = utcOffsetHours !== undefined && utcOffsetHours !== null;
  const offsetMs = useUtc ? Number(utcOffsetHours) * 3600000 : 0;
  const d = useUtc ? new Date(ms + offsetMs) : date;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const get = (unit) => {
    const map = useUtc
      ? { FullYear: 'getUTCFullYear', Month: 'getUTCMonth', Date: 'getUTCDate', Hours: 'getUTCHours', Minutes: 'getUTCMinutes', Seconds: 'getUTCSeconds', Milliseconds: 'getUTCMilliseconds', Day: 'getUTCDay' }
      : { FullYear: 'getFullYear', Month: 'getMonth', Date: 'getDate', Hours: 'getHours', Minutes: 'getMinutes', Seconds: 'getSeconds', Milliseconds: 'getMilliseconds', Day: 'getDay' };
    const fn = map[unit];
    return fn ? d[fn]() : 0;
  };
  return fmt.replace(/y{2,4}|M{1,4}|d{1,2}|H{1,2}|h{1,2}|m{1,2}|s{1,2}|S{1,3}|E|a|Z/g, (tok) => {
    if (/^y+$/.test(tok)) return pad(get('FullYear'), tok.length === 2 ? 2 : 4).slice(tok.length === 2 ? -2 : 0);
    if (tok === 'M') return String(get('Month') + 1);
    if (tok === 'MM') return pad(get('Month') + 1);
    if (tok === 'MMM' || tok === 'MMMM') return String(get('Month') + 1);
    if (tok === 'd') return String(get('Date'));
    if (tok === 'dd') return pad(get('Date'));
    if (tok === 'H') return String(get('Hours'));
    if (tok === 'HH') return pad(get('Hours'));
    if (tok === 'h' || tok === 'hh') return pad((get('Hours') % 12) || 12, tok.length);
    if (tok === 'm') return String(get('Minutes'));
    if (tok === 'mm') return pad(get('Minutes'));
    if (tok === 's') return String(get('Seconds'));
    if (tok === 'ss') return pad(get('Seconds'));
    if (/^S+$/.test(tok)) return pad(get('Milliseconds'), 3).slice(0, tok.length);
    if (tok === 'E') return String(get('Day'));
    if (tok === 'a') return get('Hours') < 12 ? 'AM' : 'PM';
    if (tok === 'Z') return '+0000';
    return tok;
  });
}

/** Android Base64 flags 兼容：URL_SAFE(8) 替换 -/_，忽略空白与 NO_WRAP/NO_PADDING。 */
function normalizeBase64(s, flags) {
  let out = String(s ?? '').replace(/\s+/g, '');
  if ((Number(flags) || 0) & 8) out = out.replace(/-/g, '+').replace(/_/g, '/');
  return out;
}

/** 将脚本侧 byte[]（普通数组 / Uint8Array / Buffer）或字符串规范化为 Buffer。 */
function toKeyBytes(v) {
  if (v === null || v === undefined) return Buffer.alloc(0);
  if (Buffer.isBuffer(v)) return v;
  if (Array.isArray(v) || v instanceof Uint8Array) return Buffer.from(v);
  return Buffer.from(String(v), 'utf-8');
}

/** 对齐 StrExtensions.strToBytes：返回 Java byte[] 语义的字节数组（UTF-8 默认，可选 charset）。 */
function javaStrToBytes(str, charset) {
  const s = String(str ?? '');
  let buf;
  if (charset && iconv && /^(gbk|gb2312|gb18030|big5|utf-16)/i.test(String(charset))) {
    try { buf = iconv.encode(s, String(charset)); } catch (_) { buf = Buffer.from(s, 'utf-8'); }
  } else {
    buf = Buffer.from(s, 'utf-8');
  }
  return Array.from(buf);
}

/** 对齐 Legado 对称加密 helper：仅支持明确算法与合法密钥长度，未识别时抛 JAVA_API_UNSUPPORTED 不伪造结果。 */
function javaCreateSymmetricCrypto(transformation, key, iv) {
  const m = /^([A-Za-z0-9]+)\/([A-Za-z0-9]+)\/([A-Za-z0-9]+)$/.exec(String(transformation || '').trim());
  if (!m) throw new Error('JAVA_API_UNSUPPORTED: createSymmetricCrypto 未提供可识别的 transformation');
  const [, algRaw, modeRaw, padRaw] = m;
  const alg = algRaw.toUpperCase(), mode = modeRaw.toUpperCase(), pad = padRaw.toLowerCase();
  if (!['AES', 'DES', 'DESEDE'].includes(alg) || !['CBC', 'ECB', 'CFB', 'OFB'].includes(mode)
    || !['pkcs5padding', 'pkcs7padding', 'nopadding', 'zeropadding'].includes(pad)) {
    throw new Error(`JAVA_API_UNSUPPORTED: createSymmetricCrypto 不支持 ${transformation}`);
  }
  const keyBuf = toKeyBytes(key);
  const expectedKey = alg === 'AES' ? [16, 24, 32] : (alg === 'DES' ? [8] : [24]);
  if (!expectedKey.includes(keyBuf.length)) {
    throw new Error(`JAVA_API_UNSUPPORTED: ${alg} 密钥长度 ${keyBuf.length} 不符合 ${expectedKey.join('/')}`);
  }
  const ivLen = alg === 'DES' ? 8 : 16;
  const ivBuf = mode === 'ECB' ? Buffer.alloc(0) : toKeyBytes(iv);
  if (mode !== 'ECB' && ivBuf.length !== ivLen) {
    throw new Error(`JAVA_API_UNSUPPORTED: ${mode} 需要 ${ivLen} 字节 IV，实际 ${ivBuf.length}`);
  }
  const modeLow = mode.toLowerCase();
  const cipherAlg = alg === 'AES' ? `aes-${keyBuf.length * 8}-${modeLow}`
    : (alg === 'DES' ? `des-${modeLow}` : `des-ede3-${modeLow}`);
  const autoPad = pad === 'pkcs5padding' || pad === 'pkcs7padding';
  const crypt = (isDecrypt, data) => {
    const input = typeof data === 'string'
      ? Buffer.from(normalizeBase64(data), 'base64')
      : toKeyBytes(data);
    const c = isDecrypt ? crypto.createDecipheriv(cipherAlg, keyBuf, ivBuf) : crypto.createCipheriv(cipherAlg, keyBuf, ivBuf);
    c.setAutoPadding(autoPad);
    let out = Buffer.concat([c.update(input), c.final()]);
    if (pad === 'zeropadding' && isDecrypt) {
      while (out.length && out[out.length - 1] === 0) out = out.subarray(0, out.length - 1);
    }
    return out;
  };
  return {
    decrypt: (data) => Array.from(crypt(true, data)),
    encrypt: (data) => Array.from(crypt(false, data)),
    decryptStr: (data) => crypt(true, data).toString('utf-8'),
    encryptStr: (data) => crypt(false, Buffer.from(String(data ?? ''), 'utf-8')).toString('base64'),
  };
}

/** 对齐 aesBase64DecodeToString：Base64 密文 + 对称密钥解密为 UTF-8 字符串。 */
function javaAesBase64DecodeToString(data, key, transformation = 'AES/CBC/PKCS5Padding', iv) {
  const cipher = javaCreateSymmetricCrypto(transformation || 'AES/CBC/PKCS5Padding', key, iv);
  return cipher.decryptStr(Buffer.from(normalizeBase64(data), 'base64'));
}

function classifyJavaApiError(e) {
  const msg = String(e?.message || e);
  if (msg.startsWith('JAVA_API_UNSUPPORTED:')) {
    return msg.replace(/^JAVA_API_UNSUPPORTED:\s*/, '').split(/\s+/)[0] || 'JAVA_API_UNSUPPORTED';
  }
  const m = /(\bjava\.[A-Za-z_$][\w$]*)\s+is not a function/.exec(msg);
  return m ? m[1] : null;
}

function runJsCore(rawCode, ctx = {}) {
  // P1-5：@webjs: 依赖 Android WebView 运行时，Node 沙箱不能安全等价执行；显式诊断而非空值伪成功
  if (/^\s*@webjs:/i.test(String(rawCode || ''))) {
    return {
      ok: false, value: '',
      events: [{ kind: 'webjs_unsupported', api: '@webjs:', reason: '@webjs: 依赖客户端 WebView 运行时，Node 沙箱无法安全等价执行；需客户端实测' }],
      errorKind: 'JS_WEBJS_UNSUPPORTED',
    };
  }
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
      return makeJavaList(String(r.value || '').split('\n').filter(Boolean).map((text) => ({ text: () => text, toString: () => text })));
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
    const libSource = ctx.jsLib === undefined || ctx.jsLib === null ? '' : String(ctx.jsLib);
    if (NET_MARKERS.test(code) || NET_MARKERS.test(libSource)) {
      events.push({ kind: 'sandbox_blocked', reason: '脚本含联网/危险 API（如 Jsoup.connect），沙箱拒绝执行；记为酷阅 js失效 诊断' });
      return { ok: false, value: '', events, errorKind: 'JS_SANDBOX_NETWORK_BLOCKED' };
    }
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
    const libRes = evalJsLib(ctx.jsLib, context, TIMEOUT_MS, events, { probe: false });
    if (!libRes.ok) return { ok: false, value: '', events, errorKind: libRes.errorKind };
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
      const api = classifyJavaApiError(e);
      if (api) {
        events.push({ kind: 'java_api_unsupported', api, stage: 'java', reason: `未实现的 Java API ${api}（运行时未支持，需客户端实测）` });
        return { ok: false, value: '', events, errorKind: 'JAVA_API_UNSUPPORTED' };
      }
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
  let lastAjaxMeta = null;
  // 同一条书源的多次脚本调用共享 java.put/java.get 状态（如 searchUrl 存 key，bookList 再读取）
  const store = ctx.sharedVars || Object.create(null);
  // 若上层 checkSource 已建立同源 Cookie 罐，则与其共享，保证搜索→详情→目录→正文的登录态连续
  const cookies = ctx.sharedCookies instanceof Map ? ctx.sharedCookies : new Map();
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

  const checkRequestBudget = () => {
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
  };
  // jsLib JSON URL 加载与 java.ajax 共用计数/超时/限额出口，防止绕过请求预算
  const budgetedFetch = (rawUrl) => {
    checkRequestBudget();
    const url = String(rawUrl || '').trim();
    requestCount++;
    const resp = ctx.syncHttp({
      url, method: 'GET', timeoutMs: Math.min(timeoutMs, 6000),
      allowPrivate: ctx.allowPrivate === true,
    }) || {};
    events.push({
      kind: 'script_http', url: redactText(url), status: Number(resp.status || 0),
      ok: !!resp.ok, error: resp.error ? redactText(resp.error).slice(0, 160) : '',
    });
    return resp;
  };

  const ajax = (rawUrl, options = {}) => {
    checkRequestBudget();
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
    const reqStarted = Date.now();
    const resp = ctx.syncHttp({
      url, method: opts.method || 'GET', body: opts.body,
      headers: opts.headers || undefined, timeoutMs: Math.min(timeoutMs, 6000),
      allowPrivate: ctx.allowPrivate === true,
    }) || {};
    const respMeta = {
      url, status: Number(resp.status || 0), ok: !!resp.ok,
      error: resp.error ? redactText(resp.error).slice(0, 160) : '',
      headers: resp.headers || {}, elapsedMs: Date.now() - reqStarted,
    };
    lastAjaxMeta = respMeta;
    events.push({
      kind: 'script_http', url: redactText(url), status: respMeta.status,
      ok: respMeta.ok, error: respMeta.error,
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
    base64Decode(s, flags) { try { return Buffer.from(normalizeBase64(s, flags), 'base64').toString('utf-8'); } catch (_) { return ''; } },
    base64Encode(s) { return Buffer.from(String(s ?? ''), 'utf-8').toString('base64'); },
    md5Encode(s) { return crypto.createHash('md5').update(String(s ?? '')).digest('hex'); },
    sha256(s) { return crypto.createHash('sha256').update(String(s ?? '')).digest('hex'); },
    // ---- P1-6 六个高频 Java binding（依据酷阅 JsExtensions.kt / AnalyzeRule.kt / AppConst.kt） ----
    timeFormat(time, format, utcOffsetHours) { return javaTimeFormat(time, format, utcOffsetHours); },
    t2s(text) { return t2sConvert(text); },
    getElements(ruleStr) {
      const expr = String(ruleStr || '').trim();
      if (isScriptRule(expr)) throw Object.assign(new Error('JAVA_API_UNSUPPORTED: java.getElements 脚本规则'), { probeErrorKind: 'JS_WEBJS_UNSUPPORTED' });
      const sel = selectElements(expr, html, baseUrl);
      if (looksLikeJsonPathRule(expr) && (ctx.json || lastJson)) {
        const r = evalSimpleJsonPath(ctx.json || lastJson, expr);
        if (r.ok && Array.isArray(r.value)) {
          return makeJavaList(r.value.map((x) => ({ text: () => String(x ?? ''), toString: () => String(x ?? '') })));
        }
      }
      // HTML 分支始终返回 Jsoup Elements 语义包装（含空集合的 text()/attr()/select()）
      return makeElementList(sel.$, sel.elements);
    },
    getStringList(rule, mContent, isUrl) {
      const expr = String(rule || '').trim();
      if (!expr) return makeJavaList([]);
      if (isScriptRule(expr)) throw Object.assign(new Error('JAVA_API_UNSUPPORTED: java.getStringList 脚本规则'), { probeErrorKind: 'JS_WEBJS_UNSUPPORTED' });
      const content = mContent !== undefined && mContent !== null ? String(mContent) : html;
      let list = [];
      if (looksLikeJsonPathRule(expr) && /^[\s]*[\[{]/.test(content)) {
        try {
          const r = evalSimpleJsonPath(JSON.parse(content), expr);
          if (r.ok) list = Array.isArray(r.value) ? r.value.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x ?? ''))) : [String(r.value ?? '')];
        } catch (_) { /* 回退声明式解析 */ }
      }
      if (!list.length && looksLikeHtml(content)) {
        // 对齐 AnalyzeByJSoup.getStringList：逐元素求值，而非把多元素拼成单串
        const $ = cheerio.load(content, { xml: { decodeEntities: false } });
        const clean = stripReplace(expr);
        const parts = clean.split('@').map((x) => x.trim()).filter(Boolean);
        const outOp = /^(text|textNodes|html|outerHtml|all|(?:data-[a-z0-9_-]+|href|src|rel|title|alt|value|style|attr\([^)]+\)))$/i.test(parts[parts.length - 1] || '')
          ? parts.pop() : 'text';
        const selExpr = parts.join('@') || '*';
        try {
          const selected = applyChain($, $.root(), selExpr);
          if (selected && typeof selected.toArray === 'function') {
            list = selected.toArray().map((el) => String(applyOp($, $(el), outOp) ?? '').trim()).filter(Boolean);
          }
        } catch (_) { /* 回退 evaluateRule */ }
      }
      if (!list.length) {
        const r = evaluateRule(expr, content, baseUrl);
        list = String(r.value || '').split('\n').map((x) => x.trim()).filter(Boolean);
      }
      list = list.map((x) => String(applyReplace(x, expr)).trim()).filter(Boolean);
      if (isUrl === true) {
        const seen = new Set();
        list = list.map((x) => { try { return new URL(x, baseUrl).toString(); } catch (_) { return x; } })
          .filter((x) => (seen.has(x) ? false : (seen.add(x), true)));
      }
      return makeJavaList(list);
    },
    strToBytes(str, charset) { return javaStrToBytes(str, charset); },
    createSymmetricCrypto(transformation, key, iv) { return javaCreateSymmetricCrypto(transformation, key, iv); },
    aesBase64DecodeToString(data, key, transformation, iv) { return javaAesBase64DecodeToString(data, key, transformation, iv); },
    base64DecodeToByteArray(str, flags) {
      if (str === undefined || str === null || !String(str).trim()) return null;
      try { return Array.from(Buffer.from(normalizeBase64(str, flags), 'base64')); }
      catch (_) { return null; }
    },
    // skipRateLimit 保留参数但不改变受控顺序执行语义（安全限额优先，详见 NODE-ENGINE-UPGRADE.md）
    ajaxAll(urlList, skipRateLimit) {
      let urls = urlList;
      if (typeof urls === 'string') { try { urls = JSON.parse(urls); } catch (_) { urls = [urls]; } }
      if (!Array.isArray(urls)) return makeJavaList([]);
      return makeJavaList(urls.map((u) => {
        try {
          const body = ajax(u);
          return makeStrResponse({ ...(lastAjaxMeta || {}), body, ok: true, status: Number(lastAjaxMeta?.status || 200) });
        } catch (e) {
          if (e.probeErrorKind === 'JS_PROBE_REQUEST_LIMIT' || e.probeErrorKind === 'JS_PROBE_TIMEOUT') throw e;
          return makeStrResponse({ url: typeof u === 'string' ? u.split(',')[0].trim() : '', body: '', status: 0, ok: false, error: redactText(String(e.message || e)).slice(0, 200) });
        }
      }));
    },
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
              select: (css) => makeElementList(doc, doc(String(css || ''))),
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
  const captureObj = `{ ${OUTPUT_NAMES.map((n) => `${n}: typeof ${n} === 'undefined' ? undefined : ${n}`).join(', ')} }`;

  try {
    const libSource = ctx.jsLib === undefined || ctx.jsLib === null ? '' : String(ctx.jsLib);
    if (UNCONTROLLED_NET_RE.test(code) || UNCONTROLLED_NET_RE.test(libSource)) {
      events.push({ kind: 'sandbox_blocked', reason: '脚本含未受控联网 API，拒绝执行；记为需客户端实测' });
      return { ok: false, value: '', events, errorKind: 'JS_SANDBOX_NETWORK_BLOCKED' };
    }
    const libRes = evalJsLib(ctx.jsLib, context, timeoutMs, events, {
      probe: true, budgetedFetch, allowPrivate: ctx.allowPrivate,
    });
    if (!libRes.ok) return { ok: false, value: '', events, errorKind: libRes.errorKind, sharedVars: { ...store } };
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
      // P0-2：绝不在 `return` 后拼前导分号（ASI 会让函数返回 undefined）；
      // 含 return 的脚本包裹进函数体并在末尾显式 `return ({...})`；其余以 `;({...})` 表达式取输出变量
      const captureExpr = `;(${captureObj})`;
      const body = trailing
        ? `${trailing.prefix}\nresult = (${trailing.expr});\n${captureExpr}`
        : (/\breturn\b/.test(trimmed)
          ? `(function(){ ${code}\n; return (${captureObj}); })()`
          : `${code}\n${captureExpr}`);
      script = new vm.Script(body, { timeout: timeoutMs });
    }
    const out = script.runInContext(context, { timeout: timeoutMs });
    const value = expressionMode
      ? out
      : (out && typeof out === 'object'
        ? pickOutput(out, resultInput, code, ctx.outputHints)
        : (out === undefined || out === null ? pickOutput({}, resultInput, code, ctx.outputHints) : out));
    events.push({ kind: 'script_probe', requests: requestCount, elapsedMs: Date.now() - started, output: redactText(value).slice(0, 120) });
    return { ok: true, value: value === undefined || value === null ? '' : String(value), events, errorKind: null, sharedVars: { ...store } };
  } catch (e) {
    // vm 超时（POSIX 下还可能被 ulimit/CPU 限额提前终止）统一归为 JS_SANDBOX_TIMEOUT，跨平台语义一致
    const isTimeout = Boolean(e && (e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out|执行超时/i.test(String(e.message || ''))));
    const api = classifyJavaApiError(e);
    if (api) events.push({ kind: 'java_api_unsupported', api, stage: 'java', reason: `未实现的 Java API ${api}（运行时未支持，需客户端实测）` });
    else events.push({ kind: 'sandbox_error', reason: String(e.message || e).slice(0, 200) });
    return { ok: false, value: '', events, errorKind: e.probeErrorKind || (api ? 'JAVA_API_UNSUPPORTED' : (isTimeout ? 'JS_SANDBOX_TIMEOUT' : 'JS_SANDBOX_ERROR')), sharedVars: { ...store } };
  }
}

function looksLikeHtml(s) { return /<[a-z][\s\S]*>/i.test(String(s || '').slice(0, 4096)); }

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
