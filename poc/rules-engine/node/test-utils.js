'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { evaluateRule, selectElements, loadDoc, extractJs, extractInlineJs } = require('../../../tools/mvp/src/rules');
const { evalSimpleJsonPath } = require('../../../tools/mvp/src/jsonPath');
const { runJsAsync } = require('../../../tools/mvp/src/jsSandbox');
const { httpRequest, MAX_BYTES } = require('../../../tools/mvp/src/fetch');
const { checkSource } = require('../../../tools/mvp/src/check');

const FIXTURES = path.resolve(__dirname, '..', 'fixtures');

function readFixture(...parts) {
  return fs.readFileSync(path.join(FIXTURES, ...parts), 'utf-8');
}
function loadJsonFixture(...parts) { return JSON.parse(readFixture(...parts)); }
function loadSourceTemplate(name, base) {
  return JSON.parse(readFixture('sources', name).replaceAll('__BASE__', base));
}

function asText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function nodeEvalRule(expr, html, baseUrl = '') {
  return evaluateRule(expr, html, baseUrl);
}

function nodeJsonPath(doc, expr) {
  return evalSimpleJsonPath(doc, expr);
}

/** Node existing engine: scriptProbe=true via runJsAsync isolated process (no custom syncHttp injected). */
async function nodeRunJs(opts = {}) {
  const { code, jsLib, ...ctx } = opts;
  const fullCode = jsLib ? `${jsLib}\n${code}` : code;
  const start = Date.now();
  const r = await runJsAsync(fullCode, {
    scriptProbe: true,
    timeoutMs: ctx.timeoutMs ?? 3000,
    maxRequests: ctx.maxRequests ?? 8,
    allowPrivate: ctx.allowPrivate === true,
    html: ctx.html ?? '',
    baseUrl: ctx.baseUrl ?? '',
    result: ctx.result ?? '',
    json: ctx.json,
    key: ctx.key ?? '',
    page: ctx.page ?? 1,
    source: ctx.source,
    sharedVars: ctx.sharedVars,
    outputHints: ctx.outputHints,
  });
  return { ...r, elapsedMs: Date.now() - start };
}

function rowHtmlFrom(ruleExpr, html, baseUrl, index = 0) {
  const sel = selectElements(ruleExpr, html, baseUrl);
  if (!sel.elements || !sel.elements.length) return '';
  return sel.$.html(sel.elements.eq(index));
}

async function nodeFetch(url, { allowPrivate = true, timeoutMs = 5000 } = {}) {
  return httpRequest(url, { timeoutMs, allowPrivate, maxBytes: MAX_BYTES });
}

module.exports = {
  FIXTURES, readFixture, loadJsonFixture, loadSourceTemplate, asText,
  nodeEvalRule, nodeJsonPath, nodeRunJs, rowHtmlFrom, nodeFetch,
  evaluateRule, selectElements, loadDoc, extractJs, extractInlineJs,
  evalSimpleJsonPath, runJsAsync, httpRequest, MAX_BYTES, checkSource,
};
