'use strict';
/**
 * Isolated JS rule sandbox for @js: / <js> / @webjs:.
 * Defense in depth:
 *  - node:vm context with codeGeneration disabled (no eval / Function)
 *  - only safe primitive globals exposed; no require/process/fetch/Buffer/globalThis
 *  - hard 3000ms watchdog
 *  - `java.getElement` / `java.getString` mapped to the already-parsed cheerio Document
 *  - any network attempt (Jsoup.connect etc.) is rejected and recorded as a sandbox event
 */
const vm = require('node:vm');
const { cheerio, evaluateRule } = require('./rules');

const TIMEOUT_MS = 3000;
const NET_MARKERS = /Jsoup\.connect|java\.net|OkHttp|fetch\s*\(|XMLHttpRequest|HttpClient/i;

function runJs(code, ctx = {}) {
  const html = ctx.html || '';
  const baseUrl = ctx.baseUrl || '';
  const resultInput = ctx.result !== undefined ? ctx.result : '';
  const events = [];
  const $ = cheerio.load(html, { xml: { decodeEntities: false } });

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
      return resolve(selector).value;
    },
    getHtml(selector) {
      const clean = cleanSelector(selector);
      return resolve(`${clean}@html`).value || $.html(clean) || '';
    },
    getUrl() { return baseUrl; },
    log(...args) { events.push({ kind: 'log', message: args.map((a) => String(a)).slice(0, 200).join(' ') }); },
  };

  const sandbox = {
    result: resultInput,
    baseUrl,
    java,
    ...(ctx.vars || {}),
    String, Number, Boolean, Array, Object, Math, JSON, RegExp, Date, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
  };
  // block obvious network primitives with clear diagnostics
  if (NET_MARKERS.test(code)) {
    events.push({ kind: 'sandbox_blocked', reason: '脚本含联网/危险 API（如 Jsoup.connect），沙箱拒绝执行；记为酷阅 js失效 诊断' });
    return { ok: false, value: '', events, errorKind: 'JS_SANDBOX_NETWORK_BLOCKED' };
  }

  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  try {
    // 兼容两种 Legado 写法：
    // 1) 表达式型（如 `"/book/" + result + "/"`）→ 直接取其值
    // 2) 语句型（含 return / 多条语句）→ 以 result 为返回值
    const trimmed = String(code || '').trim();
    let script = null;
    if (trimmed && !/\breturn\b/.test(trimmed)) {
      try {
        script = new vm.Script(`(function(){ return (${trimmed}); })()`, { timeout: TIMEOUT_MS });
      } catch (_) { script = null; }
    }
    if (!script) {
      script = new vm.Script(`(function(){ ${code}\n; return typeof result === 'undefined' ? '' : result; })()`, { timeout: TIMEOUT_MS });
    }
    const value = script.runInContext(context, { timeout: TIMEOUT_MS });
    return { ok: true, value: value === undefined || value === null ? '' : String(value), events, errorKind: null };
  } catch (e) {
    events.push({ kind: 'sandbox_error', reason: String(e.message || e).slice(0, 200) });
    return { ok: false, value: '', events, errorKind: 'JS_SANDBOX_ERROR' };
  }
}

module.exports = { runJs, TIMEOUT_MS };
