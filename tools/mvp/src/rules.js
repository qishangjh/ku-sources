'use strict';
/**
 * Legado / KUreader declarative rule evaluator (cheerio-backed).
 * Supports the syntax used by 酷阅 BookSourceCheckRepository + common extensions:
 *   @css: prefix, :lt(n)/:eq(n)/:first/:contains(), tag/class/id selectors,
 *   chained @tag.li / @textNodes / @text / @html / @href / @src,
 *   negative index, !n exclusion, -class.x exclusion, && combine, || fallback,
 *   ##regex##replacement## replacement, {{...}} placeholders.
 * Script rules (@js:, <js>, @webjs:) are NEVER executed here.
 */
const cheerio = require('cheerio');

const SCRIPT_PREFIX_RE = /^\s*(@js:|@webjs:|<js>)/i;
const JS_PREFIX_RE = /^\s*@js:/i;
/** Extract the single inline `@js:` payload from a rule expression, respecting quotes/brackets.
 *  For `tag.a.0@data-bid@js:"/book/" + result + "/"` the payload is `"/book/" + result + "/"`
 *  (previous codegen-less split mishandled `"//book//"` inside a regex literal). */
function extractInlineJs(expr) {
  const s = String(expr || '');
  const m = s.match(/@js:\s*/i);
  if (!m) return null;
  const start = m.index + m[0].length;
  let out = '';
  let quote = null;
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < s.length) { out += s[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; out += ch; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth--; out += ch; continue; }
    out += ch;
  }
  return out.trim();
}
const WEBJS_PREFIX_RE = /^\s*@webjs:/i;
const JS_BLOCK_RE = /<js>([\s\S]*?)<\/js>/i;

function isScriptRule(expr) {
  return SCRIPT_PREFIX_RE.test(String(expr || ''));
}

function extractJs(expr) {
  const s = String(expr || '');
  // P1-5：保留 @webjs: 前缀，交由运行时显式诊断 JS_WEBJS_UNSUPPORTED，避免空值伪成功
  if (WEBJS_PREFIX_RE.test(s)) return s.trim();
  if (JS_PREFIX_RE.test(s)) return s.replace(JS_PREFIX_RE, '').trim();
  const m = s.match(JS_BLOCK_RE);
  if (m) return m[1].trim();
  return null;
}

function splitTop(expr, sep) {
  // split on `||` or `&&` outside <js>...</js> blocks
  const parts = [];
  let buf = '';
  let inJs = false;
  for (let i = 0; i < expr.length; i++) {
    const rest = expr.slice(i);
    if (!inJs && /^<js>/i.test(rest)) inJs = true;
    if (inJs && /^<\/js>/i.test(rest)) { inJs = false; buf += '</js>'; i += 3; continue; }
    if (!inJs && expr.startsWith(sep, i)) {
      parts.push(buf.trim()); buf = ''; i += sep.length - 1; continue;
    }
    buf += expr[i];
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function applyReplace(value, expr) {
  // Legado: ##regex##replacement## (3 groups) or ##regex## (delete matches)
  const m3 = expr.match(/##(.*?)##(.*?)##\s*$/s);
  if (m3) {
    try { return String(value ?? '').replace(new RegExp(m3[1], 'g'), m3[2]); } catch (_) { return value; }
  }
  const m2 = expr.match(/##(.*?)##\s*$/s);
  if (m2) {
    try { return String(value ?? '').replace(new RegExp(m2[1], 'g'), ''); } catch (_) { return value; }
  }
  const m1 = expr.match(/##(.+)$/s); // legacy unclosed ##regex## (delete to end)
  if (m1) {
    try { return String(value ?? '').replace(new RegExp(m1[1], 'g'), ''); } catch (_) { return value; }
  }
  return value;
}

function stripReplace(expr) {
  return expr.replace(/##(.*?)##(.*?)##\s*$/s, '').replace(/##(.*?)##\s*$/s, '').replace(/##(.+)$/s, '').trim();
}

function toCssSelector(token) {
  let s = token.trim();
  if (!s) return '*';
  // exclusion class: -class.foo
  const neg = s.match(/^-class\.([A-Za-z0-9_-]+)/);
  if (neg) return `:not(.${neg[1]})`;
  if (/^class\./i.test(s)) return '.' + s.slice(6).trim().split(/\s+/).join('.').replace(/\./g, '.');
  if (/^id\./i.test(s)) return '#' + s.slice(3);
  // tag.a / tag.a.p / tag.a.p.q：保留tag后的类名（末尾数字索引已由 parseStep 剥离）
  if (/^tag\./i.test(s)) {
    const parts = s.slice(4).trim().split('.').filter(Boolean);
    return parts.join('.');
  }
  // Legado `[attr~=a|b|c]`：竖线表示「任一匹配」，展开为 CSS 逗号选择器
  const tilde = s.match(/^\[([A-Za-z_:][\w:.-]*)\s*~=\s*([^\]]+)\]$/);
  if (tilde) {
    // Legado `~=` 表示包含（CSS `*=`），竖线展开为「任一包含」逗号选择器
    return tilde[2].split('|').map((v) => `[${tilde[1]}*="${v.trim()}"]`).join(',');
  }
  if (/^[.#]/.test(s)) return s;
  return s;
}

function parseStep(step) {
  // e.g. "class.book-list@tag.li", "tag.a.1@href", "id.oneboolt@tag.tr.-2@tag.span.0@text"
  const parts = step.split('@');
  const selectorPart = parts[0].trim();
  let index = null;
  let excludeIndex = null;
  let sel = selectorPart;
  // trailing numeric index: tag.a.1 or tag.li.-2
  // 末尾 .N / .-N 为元素索引（Legado 中 class.odd.1 / id.chapters.-2 同样适用）
  const idxMatch = sel.match(/^(.*)\.(-?\d+)$/);
  if (idxMatch) {
    sel = idxMatch[1];
    index = parseInt(idxMatch[2], 10);
  }
  // Legado !n exclusion selector e.g. tbody@tr!0
  const bangMatch = sel.match(/^(.*)!(-?\d+)$/);
  if (bangMatch) {
    sel = bangMatch[1];
    excludeIndex = parseInt(bangMatch[2], 10);
  }
  return { css: toCssSelector(sel), index, excludeIndex, ops: parts.slice(1).map((x) => x.trim()) };
}

function applyOp($, cur, op) {
  if (/^textNodes$/i.test(op)) {
    const nodes = [];
    const walk = (node) => {
      if (node.type === 'text') { nodes.push(String(node.data || '')); return; }
      if (node.children) for (const child of node.children) walk(child);
    };
    cur.each((_, el) => walk(el));
    return nodes.join('\n');
  }
  if (/^text$/i.test(op)) return cur.text();
  if (/^html$/i.test(op)) return cur.html() || '';
  if (/^outerHtml$/i.test(op)) return $.html(cur);
  if (/^(href|src|rel|title|alt|value|style|data-src)$/i.test(op)) return cur.attr(op.toLowerCase()) || '';
  // 通用属性提取：支持 data-* / data-xxx 等任意 attr（Legado 中 @data-bid 等同样有效）
  if (/^(data-[a-z0-9_-]+|name|id|class|content|type|role)$/i.test(op)) return cur.attr(op.toLowerCase()) || '';
  const attrCall = op.match(/^attr\(([^)]+)\)$/i);
  if (attrCall) return cur.attr(attrCall[1].trim().toLowerCase()) || '';
  if (/^all$/i.test(op)) return cur.toArray().map((el) => $(el).text()).join('\n');
  const sub = parseStep(op);
  let next = cur.find(sub.css);
  if (!next.length && sub.css !== '*') next = cur.filter(sub.css);
  if (sub.excludeIndex !== null) {
    const idx = sub.excludeIndex < 0 ? next.length + sub.excludeIndex : sub.excludeIndex;
    next = excludeByIndex(next, idx);
  }
  if (sub.index !== null) {
    const idx = sub.index < 0 ? next.length + sub.index : sub.index;
    next = next.eq(idx);
  }
  return next;
}

/** Legado `text.关键词`：按包含文本定位最小元素（常用于 text.章节目录@href 等目录入口）。 */
function selectByText($, root, keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return $();
  const scope = root && typeof root.find === 'function' ? root : $.root();
  const matched = scope.find('*').toArray().filter((el) => String($(el).text() || '').includes(kw));
  const minimal = matched.filter((el) => !$(el).find('*').toArray().some((child) => String($(child).text() || '').includes(kw)));
  return $(minimal.length ? minimal : matched);
}

function applyChain($, root, chainExpr) {
  const tokens = chainExpr.split('@').map((s) => s.trim()).filter(Boolean);
  if (!tokens.length) return root;
  const textMatch = tokens[0].match(/^text\.([\s\S]+)$/i);
  if (textMatch) {
    let cur = selectByText($, root, textMatch[1]);
    const nextOp = (tokens[1] || '').trim().toLowerCase();
    if (/^(href|src|data-[a-z0-9_-]+|content|value|title|alt)$/.test(nextOp)) {
      // 属性读取时允许从文本节点上溯到最近的承载属性元素（如 <span>章节目录</span> 在 <a href> 内）
      cur = $(cur.toArray().map((el) => {
        const $el = $(el);
        if ($el.attr(nextOp) !== undefined) return el;
        return $el.closest(`[${nextOp}]`).get(0) || $el.find(`[${nextOp}]`).get(0) || el;
      }));
    }
    for (const op of tokens.slice(1)) cur = applyOp($, cur, op);
    return cur;
  }
  // Legado 简写：chapterUrl="href" / chapterName="text" 等裸属性直接作用于当前元素
  if (/^(text|textNodes|href|src|html|outerHtml|all)$/i.test(tokens[0]) && tokens.length === 1) {
    let target = root;
    if (target && typeof target.get === 'function' && target.get(0) && target.get(0).type === 'root') {
      const firstTag = target.find('*').first();
      if (firstTag.length) target = firstTag;
    }
    return applyOp($, target, tokens[0]);
  }
  let cur = root;
  // first token is a CSS selector (with optional index / !n)
  const p = parseStep(tokens[0]);
  if (p.css !== '*') {
    const found = cur.find(p.css);
    cur = found.length ? found : cur.filter(p.css);
  }
  if (p.excludeIndex !== null) {
    const idx = p.excludeIndex < 0 ? cur.length + p.excludeIndex : p.excludeIndex;
    cur = excludeByIndex(cur, idx);
  }
  if (p.index !== null) {
    const idx = p.index < 0 ? cur.length + p.index : p.index;
    cur = cur.eq(idx);
  }
  for (const op of tokens.slice(1)) cur = applyOp($, cur, op);
  return cur;
}


/** 找到顶层 `@put:{...}`（跳过 `<js>...</js>` 与 `@js:` 脚本体），返回 { main, putBody }。 */
function splitPutRule(expr) {
  const s = String(expr || '');
  let inJsBlock = false;
  for (let i = 0; i < s.length; i++) {
    if (!inJsBlock && /^<js>/i.test(s.slice(i))) { inJsBlock = true; i += 3; continue; }
    if (inJsBlock && /^<\/js>/i.test(s.slice(i))) { inJsBlock = false; i += 4; continue; }
    if (inJsBlock) continue;
    if (/^@js:/i.test(s.slice(i))) return { main: s, putBody: null };
    if (/^@put:\s*\{/i.test(s.slice(i))) {
      const braceStart = s.indexOf('{', i);
      let depth = 0, quote = null, end = -1;
      for (let j = braceStart; j < s.length; j++) {
        const ch = s[j];
        if (quote) {
          if (ch === '\\' && j + 1 < s.length) { j++; continue; }
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) { end = j; break; } }
      }
      if (end < 0) return { main: s, putBody: null };
      return { main: s.slice(0, i).trim(), putBody: s.slice(braceStart + 1, end) };
    }
  }
  return { main: s, putBody: null };
}

function unquotePutToken(s) {
  const v = String(s || '').trim();
  const m = v.match(/^(["'])([\s\S]*)\1$/);
  return m ? m[2].replace(/\\(["'\\])/g, '$1') : v;
}

/** 解析 `@put:{k1:"rule1", k2:rule2}` 中的顶层键值对；按首个引号外的 `:` 切分。 */
function parsePutMap(body) {
  const out = [];
  let buf = '', quote = null, depth = 0;
  const flush = () => {
    const item = buf.trim();
    buf = '';
    if (!item) return;
    let q = null, d = 0, colon = -1;
    for (let i = 0; i < item.length; i++) {
      const ch = item[i];
      if (q) {
        if (ch === '\\' && i + 1 < item.length) { i++; continue; }
        if (ch === q) q = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
      if (ch === '{' || ch === '[' || ch === '(') d++;
      else if (ch === '}' || ch === ']' || ch === ')') d--;
      else if (ch === ':' && d === 0) { colon = i; break; }
    }
    if (colon < 0) return;
    const key = unquotePutToken(item.slice(0, colon));
    const rule = unquotePutToken(item.slice(colon + 1));
    if (key) out.push({ key, rule });
  };
  for (let i = 0; i < String(body || '').length; i++) {
    const ch = String(body)[i];
    if (quote) {
      buf += ch;
      if (ch === '\\' && i + 1 < String(body).length) { buf += String(body)[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; buf += ch; continue; }
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    else if (ch === '}' || ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) { flush(); continue; }
    buf += ch;
  }
  flush();
  return out;
}

/** 将 `@get:{key}` 替换为当前书源共享变量值（不改写 `<js>` 脚本体）。 */
function resolveGetVars(expr, vars) {
  const s = String(expr || '');
  if (!vars || !s.includes('@get:')) return s;
  let inJsBlock = false, out = '';
  for (let i = 0; i < s.length; ) {
    if (!inJsBlock && /^<js>/i.test(s.slice(i))) { inJsBlock = true; out += s.slice(i, i + 4); i += 4; continue; }
    if (inJsBlock && /^<\/js>/i.test(s.slice(i))) { inJsBlock = false; out += s.slice(i, i + 5); i += 5; continue; }
    if (!inJsBlock && /^@get:\s*\{/i.test(s.slice(i))) {
      const m = s.slice(i).match(/^@get:\s*\{([^}]*)\}/i);
      if (m) {
        const key = unquotePutToken(m[1]);
        out += String(vars[key] ?? '');
        i += m[0].length;
        continue;
      }
    }
    out += s[i++];
  }
  return out;
}

const { looksLikeJsonPathRule, evalSimpleJsonPath } = require('./jsonPath');

/** 执行 `@put:{...}` 并将结果写入共享 vars；供声明式与 JSON 规则共用。 */
function applyPutMap(body, { $, root, html, baseUrl, vars, json }) {
  const entries = parsePutMap(body);
  for (const { key, rule } of entries) {
    let value = '';
    try {
      if (json !== undefined && json !== null && looksLikeJsonPathRule(rule)) {
        const r = evalSimpleJsonPath(json, rule);
        value = r.ok ? (r.value && typeof r.value === 'object' ? JSON.stringify(r.value) : String(r.value)) : '';
      } else {
        const expr = rule.startsWith('@@') ? rule.slice(2) : rule;
        const r = evaluateRule(resolveGetVars(expr, vars), html, baseUrl, { $, root, vars });
        value = r.value;
      }
    } catch (_) { value = ''; }
    vars[key] = String(value ?? '').trim();
  }
  return entries;
}

function applyStep($, selection, step) {
  return applyChain($, selection, step);
}

/** Cheerio 1.x `.filter(fn)` 回调签名为 (index, element)，按索引排除并忽略越界值。 */
function excludeByIndex(selection, idx) {
  if (idx < 0 || idx >= selection.length) return selection;
  return selection.filter((i) => i !== idx);
}

function toText($, value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  // cheerio 1.x 移除了 .jquery 标记，改用 toArray() + length 识别集合
  if (value && typeof value === 'object' && typeof value.toArray === 'function' && typeof value.length === 'number') {
    return value.toArray().map((el) => $(el).text().trim()).filter(Boolean).join('\n');
  }
  return String(value);
}

/**
 * Evaluate one declarative rule expression against parsed HTML.
 * Returns { value, hits, needsJs, jsCode, error }
 */
function loadDoc(html) {
  return cheerio.load(html || '', { xml: { decodeEntities: false } });
}

/** Select element(s) matched by a bookList-like rule (before extracting text). */
function selectElements(expr, html, baseUrl, opts = {}) {
  const raw = String(expr || '').trim();
  if (!raw) return { $: loadDoc(html), elements: null, needsJs: false, jsCode: null, hits: 0 };
  if (isScriptRule(raw)) return { $: loadDoc(html), elements: null, needsJs: true, jsCode: extractJs(raw), hits: 0 };
  const $ = opts.$ || (typeof opts.getDoc === 'function' ? opts.getDoc() : loadDoc(html));
  const vars = opts.vars || null;
  const put = splitPutRule(raw);
  if (put.putBody && vars) applyPutMap(put.putBody, { $, root: opts.root || $.root(), html, baseUrl, vars, json: opts.json });
  const effective = resolveGetVars(put.main, vars);
  if (!effective.trim()) return { $, elements: null, needsJs: false, jsCode: null, hits: 0 };
  for (const part of splitTop(stripReplace(effective), '||')) {
    if (!part) continue;
    if (isScriptRule(part)) return { $, elements: null, needsJs: true, jsCode: extractJs(part), hits: 0 };
    // Legado 允许「声明式规则\n<js>脚本</js>」连写；解析选择器时只取声明式前缀
    const clean = part.replace(/^@css:/i, '').split(/<js>|@js:/i)[0].trim();
    if (!clean) continue;
    let selection;
    try { selection = applyChain($, opts.root || $.root(), clean); } catch (_) { continue; }
    if (typeof selection === 'string') selection = null;
    if (selection && selection.length) {
      return { $, elements: selection, needsJs: false, jsCode: null, hits: selection.length };
    }
  }
  return { $, elements: null, needsJs: false, jsCode: null, hits: 0 };
}

function evaluateRule(expr, html, baseUrl, opts = {}) {
  let raw = String(expr || '').trim();
  if (!raw) return { value: '', hits: 0, needsJs: false, jsCode: null, error: null };
  const vars = opts.vars || null;
  const put = splitPutRule(raw);
  const putEntries = put.putBody && vars ? applyPutMap(put.putBody, { $: opts.$ || (typeof opts.getDoc === 'function' ? opts.getDoc() : loadDoc(html)), root: opts.root, html, baseUrl, vars, json: opts.json }) : [];
  if (put.putBody) raw = put.main;
  if (!raw) return { value: '', hits: putEntries.length ? 1 : 0, needsJs: false, jsCode: null, error: null };
  if (isScriptRule(raw)) {
    return { value: '', hits: 0, needsJs: true, jsCode: extractJs(raw), error: null };
  }
  // JSON 响应对象的声明式 JSONPath 求值（与 check.js 的 JSON 分支同源）
  if (opts.json !== undefined && opts.json !== null && looksLikeJsonPathRule(raw)) {
    for (const part of splitTop(stripReplace(raw), '||')) {
      const r = evalSimpleJsonPath(opts.json, part.replace(/^@json:/i, ''));
      if (r.ok && r.value !== undefined && r.value !== null) {
        const val = typeof r.value === 'object' ? JSON.stringify(r.value) : String(r.value);
        return { value: applyReplace(val, raw), hits: 1, needsJs: false, jsCode: null, error: null };
      }
    }
    return { value: '', hits: 0, needsJs: false, jsCode: null, error: null };
  }
  const $ = opts.$ || (typeof opts.getDoc === 'function' ? opts.getDoc() : loadDoc(html));
  const root = opts.root || $.root();
  const fallbackParts = splitTop(stripReplace(raw), '||');
  let lastErr = null;
  for (const part of fallbackParts) {
    if (!part) continue;
    // `@get:{key}` 独立使用时是字面量变量值（可带 ##正则##替换），不得当作 CSS 选择器
    const getLit = vars ? part.match(/^@get:\s*\{([^}]*)\}/i) : null;
    if (getLit) {
      const val = applyReplace(String(vars[unquotePutToken(getLit[1])] ?? ''), raw);
      if (String(val).trim()) return { value: val, hits: 1, needsJs: false, jsCode: null, error: null };
      continue;
    }
    const resolvedPart = resolveGetVars(part, vars);
    // 内嵌 @get 的绝对 URL 模板是字面量地址，不作为 CSS 选择器
    if (part.includes('@get:') && /^https?:\/\//i.test(resolvedPart.trim())) {
      return { value: applyReplace(resolvedPart.trim(), raw), hits: 1, needsJs: false, jsCode: null, error: null };
    }
    if (isScriptRule(resolvedPart)) {
      return { value: '', hits: 0, needsJs: true, jsCode: extractJs(resolvedPart), error: null };
    }
    const andParts = splitTop(resolvedPart, '&&');
    const values = [];
    let ok = true;
    for (const sub of andParts) {
      // 内联 @js:（如 tag.a.0@data-bid@js:"/book/" + result + "/"）交由调用方沙箱求值，本解析器不执行脚本
      const inlineJs = extractInlineJs(sub);
      if (inlineJs !== null) {
        const idx = sub.search(/@js:\s*/i);
        const prior = idx >= 0 ? sub.slice(0, idx).trim() : '';
        return { value: '', hits: 0, needsJs: true, jsCode: inlineJs, jsPrefix: prior, error: null };
      }
      const clean = sub.replace(/^@css:/i, '').split(/<js>|@js:/i)[0].trim();
      if (!clean) { ok = false; break; }
      try {
        const selection = applyChain($, root, clean);
        const text = toText($, selection);
        const hits = typeof selection === 'string' ? (text.trim() ? 1 : 0) : selection.length;
        if (hits === 0) continue; // && merges available parts, empty parts contribute nothing
        values.push(text.trim());
      } catch (e) { lastErr = e.message; ok = false; break; }
    }
    if (ok && values.length) {
      const joined = values.join('\n');
      return { value: applyReplace(joined, raw), hits: andParts.length, needsJs: false, jsCode: null, error: null };
    }
  }
  return { value: '', hits: 0, needsJs: false, jsCode: null, error: lastErr };
}

// 模板替换统一由 templateParser 提供（与 Python 权威引擎对齐），避免两套语义漂移
const { fillTemplate } = require('./templateParser');

module.exports = {
  cheerio, evaluateRule, selectElements, loadDoc, isScriptRule, extractJs, extractInlineJs, fillTemplate,
  splitTop, applyReplace, stripReplace, applyChain, applyOp,
  splitPutRule, parsePutMap, resolveGetVars, applyPutMap,
};
