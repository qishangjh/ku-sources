'use strict';
/**
 * searchUrl / exploreUrl 纯模板解析（与 Python 权威校验引擎对齐）。
 * 语义基准：HapeLee/legado-with-MD3@0fa3bcb。
 * 仅做纯字符串与受限字面量处理：禁止 eval / new Function / vm 动态执行，不执行书源 JS。
 */
const HEADER_WHITELIST = new Set(['user-agent', 'referer', 'accept', 'accept-language']);
const SECRET_RE = /(github_pat_[A-Za-z0-9_]{10,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/gi;
const DIRTY_URL_RE = /[<>]|\{\{|\}\}|[\r\n\t]/;

function redactText(text) {
  return String(text ?? '').replace(SECRET_RE, '[REDACTED]');
}

/** 与 Python eval_page_expression 对齐：仅数字、page、+ - * / 与括号的安全求值，无 eval。 */
function evalPageExpression(expr, page = 1) {
  let cleaned = String(expr || '').trim().replace(/\bpage\b/gi, String(page)).replace(/\s+/g, '');
  if (!cleaned || !/^[0-9+\-*/().]+$/.test(cleaned)) return null;
  const tokens = cleaned.match(/[0-9.]+|[+\-*/()]/g) || [];
  let pos = 0;
  const parseNumber = () => {
    if (pos >= tokens.length || !/^[0-9.]+$/.test(tokens[pos])) return null;
    const v = Number(tokens[pos++]);
    return Number.isFinite(v) ? v : null;
  };
  const parseFactor = () => {
    if (pos < tokens.length && tokens[pos] === '(') {
      pos++;
      const inner = parseExpr();
      if (inner === null || pos >= tokens.length || tokens[pos] !== ')') return null;
      pos++;
      return inner;
    }
    return parseNumber();
  };
  const parseTerm = () => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < tokens.length && (tokens[pos] === '*' || tokens[pos] === '/')) {
      const op = tokens[pos++];
      const right = parseFactor();
      if (right === null || (op === '/' && right === 0)) return null;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };
  const parseExpr = () => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < tokens.length && (tokens[pos] === '+' || tokens[pos] === '-')) {
      const op = tokens[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const result = parseExpr();
  return pos === tokens.length && result !== null ? result : null;
}

/** Legado 分页括号 `<a,b,c>`：1-based、超界取最后一项；归一化 `<{{page}}>`/`<1>` 包裹尖括号。 */
function expandPageBrackets(expr, page = 1) {
  let text = String(expr ?? '').replace(/<(\{\{[^}]+\}\}|\d+)>/g, '$1');
  const idx = Math.min(Math.max(1, Number(page) || 1), 10 ** 6) - 1;
  return text.replace(/<([^<>\s]*,[^<>\s]*)>/g, (_, inner) => {
    const parts = inner.split(',');
    return parts[Math.min(idx, parts.length - 1)];
  });
}

let iconvLite = null;
try { iconvLite = require('iconv-lite'); } catch (_) { /* 可选依赖，缺失时回退 UTF-8 */ }

/** 按书源 searchUrl 尾部选项的 charset 对 {{key}} 做百分号编码（GBK/GB2312/GB18030/Big5 等）。 */
function encodeKeywordForCharset(keyword, charset = '') {
  const cs = String(charset || '').trim().toLowerCase();
  if (!cs || cs.replace(/[-_]/g, '') === 'utf8' || !iconvLite) return encodeURIComponent(keyword);
  try {
    return [...iconvLite.encode(String(keyword), cs)]
      .map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
  } catch (_) { return encodeURIComponent(keyword); }
}

/** 替换 {{key}}/{{encodeURIComponent(key)}}/{{encodeURI(key)}}/{{page}}/{{page-1}} 与 page 四则算术；无 eval。 */
function substituteTemplates(text, keyword = 'abc123', page = 1, charset = '') {
  const unresolved = [];
  const encodedKey = encodeKeywordForCharset(keyword, charset);
  const out = String(text ?? '').replace(/\{\{([^}]+)\}\}/g, (_, rawExpr) => {
    const expr = rawExpr.trim();
    const low = expr.toLowerCase();
    if (low === 'key') return encodedKey;
    if (low === 'encodeuricomponent(key)') return encodedKey;
    if (low === 'encodeuri(key)') return charset ? encodedKey : encodeURI(keyword);
    if (low === 'page') return String(page);
    if (low === 'page-1') return String(page - 1);
    const value = evalPageExpression(expr, page);
    if (value !== null) return Number.isInteger(value) ? String(value) : String(value);
    unresolved.push(expr);
    return '***';
  });
  return { text: out, unresolved };
}

/** 向后兼容 fillTemplate(expr, vars) 签名；vars 支持 key/page/'page-1'。 */
function fillTemplate(expr, vars = {}) {
  const { text } = substituteTemplates(expr, vars.key !== undefined ? String(vars.key) : 'abc123', Number(vars.page) || 1);
  return text;
}

/** 请求 URL 预检：返回空串合法，否则返回结构化拒绝原因。 */
function validateRequestUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return 'URL 为空';
  if (/[\x00-\x1f\x7f\s]/.test(url)) return 'URL 含控制字符或空白';
  if (DIRTY_URL_RE.test(url)) return 'URL 含未解析占位符或分页括号';
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'URL 协议或主机非法';
    if (!u.hostname) return 'URL 协议或主机非法';
    // 触发端口合法性校验
    void u.port;
  } catch (_) {
    return 'URL 语法非法';
  }
  return '';
}

/** 阻断诊断中的 URL 展示字段：剥离选项块、换行、尖括号与未解析模板并脱敏，绝不进入请求层。 */
function safeUrlField(url) {
  let text = String(url ?? '').replace(/[\r\n\t]+/g, ' ');
  text = text.replace(/,\s*\{.*$/, '');
  for (const token of ['{{', '}}', '<', '>']) text = text.split(token).join('');
  return redactText(text.replace(/\s+/g, ' ').trim());
}

function isBalancedBracedObject(text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i === text.length - 1;
      if (depth < 0) return false;
    }
  }
  return false;
}

/** 从右向左定位尾部 `,{...}` 选项块（排除 `<,{{page}}.html>` 与 `{{`），返回 { head, optionsText, balanced }。 */
function splitTrailingOptions(raw) {
  const text = String(raw ?? '').trim();
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] !== '{') continue;
    let comma = i - 1;
    while (comma >= 0 && /\s/.test(text[comma])) comma--;
    if (comma < 0 || text[comma] !== ',') continue;
    if (comma > 0 && text[comma - 1] === '<') continue;
    const head = text.slice(0, comma).trim();
    if (!head) continue;
    const optionsText = text.slice(i).trim();
    const balanced = optionsText.endsWith('}') && isBalancedBracedObject(optionsText);
    // 截断选项块仅在确实呈现键值特征时剥离，避免误伤分页括号
    if (!balanced && (head.includes('<') || !/["']?[A-Za-z_$][\w$-]*["']?\s*:/.test(optionsText))) continue;
    return { head, optionsText, balanced };
  }
  return { head: text, optionsText: '', balanced: false };
}

const LOOSE_PAIR_RE = /([A-Za-z_$][\w$-]*|"[^"]*"|'[^']*')\s*:\s*('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|true|false|null|-?\d+(?:\.\d+)?)/g;

/** 受限安全解析单引号/无引号键的扁平对象字面量；禁止代码执行与嵌套对象。 */
function parseLooseOptions(optionsText) {
  try {
    const text = String(optionsText ?? '').trim();
    if (!text.startsWith('{') || !text.endsWith('}')) return null;
    const inner = text.slice(1, -1).trim();
    if (!inner) return {};
    const result = {};
    let pos = 0;
    LOOSE_PAIR_RE.lastIndex = 0;
    let match;
    while ((match = LOOSE_PAIR_RE.exec(inner)) !== null) {
      if (inner.slice(pos, match.index).trim()) return null;
      let key = match[1];
      if (key.startsWith("'") && key.endsWith("'")) key = key.slice(1, -1);
      else if (key.startsWith('"') && key.endsWith('"')) key = JSON.parse(key);
      const rawVal = match[2];
      let val;
      if (rawVal === 'true') val = true;
      else if (rawVal === 'false') val = false;
      else if (rawVal === 'null') val = null;
      else if (rawVal.startsWith('"')) val = JSON.parse(rawVal);
      else if (rawVal.startsWith("'")) val = rawVal.slice(1, -1).replace(/\\([\\'nrt])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' }[c] ?? c));
      else val = Number(rawVal);
      result[String(key)] = val;
      pos = match.index + match[0].length;
      const rest = inner.slice(pos).trim();
      if (rest.startsWith(',')) {
        pos = inner.indexOf(',', pos) + 1;
      } else if (rest) {
        return null;
      }
    }
    return inner.slice(pos).trim() === '' ? result : null;
  } catch (_) {
    return null;
  }
}

function pickHeaders(rawHeaders) {
  const headers = {};
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) return headers;
  for (const [k, v] of Object.entries(rawHeaders)) {
    if (HEADER_WHITELIST.has(String(k).toLowerCase()) && typeof v === 'string') headers[String(k)] = redactText(v);
  }
  return headers;
}

function blockingTemplate(head, reason, extra = {}) {
  return {
    url: safeUrlField(head),
    options: { method: 'GET', body: '', headers: {} },
    blocking_reason: reason,
    error_kind: 'TEMPLATE_UNRESOLVABLE',
    ...extra,
  };
}

const KEY_SUPPORTED = new Set(['key', 'encodeuri(key)', 'encodeuricomponent(key)']);

/** 解析 searchUrl；保持 { url, options, raw, inlineScript, error, disabled, script } 兼容并新增 blocking_reason/error_kind。 */
function parseSearchUrl(expr, baseUrl, key = 'abc123', helpers = {}) {
  const raw = String(expr ?? '').trim();
  if (!raw || raw === '-') return { disabled: true, error: '搜索链接规则为空' };
  const isScriptRule = helpers.isScriptRule || (() => false);
  const extractJs = helpers.extractJs || (() => null);
  const extractInlineJs = helpers.extractInlineJs || (() => null);
  if (isScriptRule(raw)) return { script: extractJs(raw), raw };

  const inlineScript = extractInlineJs(raw);
  const head = inlineScript !== null ? raw.split(/@js:/i)[0].trim() : raw;
  const { head: urlPart, optionsText, balanced } = splitTrailingOptions(head);
  let options = { method: 'GET', body: '', headers: {} };
  if (optionsText) {
    if (!balanced) {
      return blockingTemplate(urlPart, '搜索地址尾部选项块无法解析，已剥离选项块，工具不执行脚本', { raw, inlineScript });
    }
    let parsed = null;
    try { parsed = JSON.parse(optionsText); } catch (_) { parsed = parseLooseOptions(optionsText); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return blockingTemplate(urlPart, '搜索地址尾部选项块无法安全解析，已剥离选项块，工具不执行脚本', { raw, inlineScript });
    }
    options = {
      method: typeof parsed.method === 'string' ? parsed.method.toUpperCase() : 'GET',
      body: typeof parsed.body === 'string' ? parsed.body : '',
      headers: pickHeaders(parsed.headers),
      charset: typeof parsed.charset === 'string' ? parsed.charset.trim() : '',
    };
  }

  const placeholders = [];
  for (const m of String(urlPart + '\n' + options.body).matchAll(/\{\{([^}]+)\}\}/g)) {
    const token = m[1].trim();
    if (!placeholders.includes(token)) placeholders.push(token);
  }
  if (!placeholders.some((p) => KEY_SUPPORTED.has(p.toLowerCase()))) {
    return blockingTemplate(urlPart, '搜索地址缺少 {{key}} 占位符，客户端无法把书名填进网址', { raw, inlineScript, placeholders, options });
  }

  const urlSub = substituteTemplates(expandPageBrackets(urlPart, 1), key, 1, options.charset);
  const bodySub = substituteTemplates(options.body, key, 1, options.charset);
  const headerSub = {};
  for (const [hk, hv] of Object.entries(options.headers)) headerSub[hk] = substituteTemplates(hv, key, 1).text;
  const unresolved = [...urlSub.unresolved, ...bodySub.unresolved];
  if (unresolved.length) {
    return blockingTemplate(urlSub.text, `搜索地址含无法解析的占位符 {{${unresolved.join('、')}}}，工具不执行脚本，请在客户端实测`,
      { raw, inlineScript, placeholders, options: { ...options, body: bodySub.text, headers: headerSub } });
  }
  // 相对路径在 urljoin 之前仅检查模板/控制字符，协议与主机留给解析后的 validateRequestUrl
  if (DIRTY_URL_RE.test(urlSub.text) || /[\x00-\x1f\x7f\s]/.test(urlSub.text)) {
    return blockingTemplate(urlSub.text, '搜索地址含未解析占位符或非法字符',
      { raw, inlineScript, placeholders, options: { ...options, body: bodySub.text, headers: headerSub } });
  }
  let resolved;
  try {
    resolved = /^https?:\/\//i.test(urlSub.text) ? urlSub.text : new URL(urlSub.text, String(baseUrl || 'https://example.com/')).toString();
  } catch (_) {
    return blockingTemplate(urlSub.text, '搜索地址不是合法 URL', { raw, inlineScript, placeholders, options });
  }
  const badResolved = validateRequestUrl(resolved);
  if (badResolved) return blockingTemplate(resolved, `搜索地址不是合法 URL（${badResolved}）`, { raw, inlineScript, placeholders, options });
  return {
    url: resolved,
    options: { ...options, body: bodySub.text, headers: headerSub },
    raw, inlineScript, placeholders, blocking_reason: '', error_kind: null,
  };
}

/** 解析 exploreUrl；返回与既有 checkSource 兼容的对象数组，统一走 resolveItem。 */
function parseExploreUrls(expr, baseUrl = '', helpers = {}) {
  const raw = String(expr ?? '').trim();
  if (!raw || raw === '-') return [];
  const isScriptRule = helpers.isScriptRule || (() => false);
  const extractJs = helpers.extractJs || (() => null);
  if (isScriptRule(raw)) return [{ script: extractJs(raw), raw }];

  let candidates = [];
  if (raw.startsWith('[')) {
    try {
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [{ script: null, raw, error: 'JS_UNOBSERVABLE' }];
      for (const item of arr) {
        if (item && typeof item === 'object' && typeof item.url === 'string') candidates.push({ url: item.url, title: item.title || '' });
        else if (typeof item === 'string') candidates.push({ url: item, title: '' });
      }
    } catch (_) {
      // 截断/非法 JSON 数组：回退提取 "url" 字段
      candidates = [...raw.matchAll(/"url"\s*:\s*"([^"]+)"/g)].map((m) => ({ url: m[1], title: '' }));
      if (!candidates.length) return [{ script: null, raw, error: 'exploreUrl JSON 无法解析' }];
    }
  } else if (raw.includes('::')) {
    candidates = raw.split(/\r?\n/).map((line) => {
      const idx = line.indexOf('::');
      return idx < 0 ? null : { title: line.slice(0, idx).trim(), url: line.slice(idx + 2).trim() };
    }).filter(Boolean);
  } else {
    candidates = [{ title: '', url: raw }];
  }

  const base = String(baseUrl || 'https://example.com/');
  const seen = new Set();
  const out = [];
  for (const item of candidates) {
    const text = String(item.url ?? '').trim();
    if (!text || text === '-') continue;
    if (/\{\{java\./i.test(text)) return [{ script: null, raw, error: 'JS_UNOBSERVABLE' }];
    if (/@js:|@webjs:|<js>/i.test(text)) {
      const inline = helpers.extractInlineJs ? helpers.extractInlineJs(text) : null;
      return [{ script: inline || extractJs(text) || text, raw }];
    }
    const cleaned = splitTrailingOptions(text).head;
    const sub = substituteTemplates(expandPageBrackets(cleaned, 1), 'abc123', 1);
    if (sub.unresolved.length || DIRTY_URL_RE.test(sub.text)) continue;
    let resolved;
    try { resolved = /^https?:\/\//i.test(sub.text) ? sub.text : new URL(sub.text, base).toString(); }
    catch (_) { continue; }
    if (validateRequestUrl(resolved) || seen.has(resolved)) continue;
    seen.add(resolved);
    out.push({ url: resolved, title: item.title || '', raw });
  }
  return out;
}

module.exports = {
  evalPageExpression, expandPageBrackets, substituteTemplates, fillTemplate,
  validateRequestUrl, safeUrlField, splitTrailingOptions, parseLooseOptions,
  parseSearchUrl, parseExploreUrls, HEADER_WHITELIST,
};
