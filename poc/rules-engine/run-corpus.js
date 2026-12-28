'use strict';
/**
 * Syntax compatibility corpus scan over real repository sources (no code or credentials written to output):
 * extracts every <js>...</js>, @js: payload and jsLib from sources/full-670-normalized.json,
 * deduplicates by content hash, then compiles each snippet with Node vm and Rhino 1.9.3 (POC JVM).
 * Run: node poc/rules-engine/run-corpus.js
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { JvmClient } = require('./node/jvm-client');
const { normalizeScriptSyntax } = require('../../tools/mvp/src/jsRuntimeCore');

const SOURCES_FILE = path.resolve(__dirname, '..', '..', 'sources', 'full-670-normalized.json');

function extractFromText(text, kind, out) {
  const s = String(text || '');
  if (!s) return;
  if (/<js>/i.test(s)) {
    const re = /<js>([\s\S]*?)<\/js>/gi;
    let m;
    while ((m = re.exec(s))) {
      const code = m[1].trim();
      // `<js>##regex##replacement</js>` is a Legado replacement fragment, not a JS program.
      if (code && !code.startsWith('##')) out.push({ code, kind });
    }
  }
  if (/@js:/i.test(s)) {
    // Take the payload after the first @js: (inline @js in field expressions / searchUrl / exploreUrl).
    const idx = s.toLowerCase().indexOf('@js:');
    const code = s.slice(idx + 4).trim();
    if (code) out.push({ code, kind });
  }
}

function nodeCanCompile(rawCode) {
  const code = normalizeScriptSyntax(rawCode);
  for (const src of [code, `(${code})`, `(function(){\n${code}\n})`]) {
    try { new vm.Script(src); return { ok: true }; } catch (e) { /* try next wrapper */ }
  }
  try { new vm.Script(code); } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 160) }; }
  return { ok: false, error: 'syntax error' };
}

function rhinoFeatureBucket(code) {
  const buckets = [];
  if (/(^|[^\w.$])class\s+[A-Za-z_$]/.test(code)) buckets.push('class');
  if (/\bfor\s*\([^;)]*\bof\b/.test(code)) buckets.push('for-of');
  if (/\basync\b|\bawait\b/.test(code)) buckets.push('async/await');
  if (/\?\./.test(code)) buckets.push('optional-chaining');
  if (/\?\?(?!\?)/.test(code)) buckets.push('nullish');
  if (/\.\.\./.test(code)) buckets.push('spread/rest');
  if (/=>/.test(code)) buckets.push('arrow');
  if (/\b(let|const)\b/.test(code)) buckets.push('let/const');
  if (/`/.test(code)) buckets.push('template-literal');
  return buckets;
}

function normalizeErr(msg) {
  return String(msg || '').replace(/\(rule#\d+\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function main() {
  const raw = JSON.parse(fs.readFileSync(SOURCES_FILE, 'utf-8'));
  const sources = [];
  const seenSources = new Set();
  for (const s of raw) {
    const key = `${String(s.bookSourceUrl || '').trim()}\u0000${String(s.bookSourceName || '').trim()}`;
    if (seenSources.has(key)) continue;
    seenSources.add(key);
    sources.push(s);
  }
  const snippets = new Map();
  const sourcesWithScripts = new Set();
  const jsLibSources = new Set();
  let jsLibCount = 0;
  for (let si = 0; si < sources.length; si++) {
    const s = sources[si];
    const found = [];
    if (String(s.jsLib || '').trim()) {
      jsLibSources.add(si);
      jsLibCount++;
      found.push({ code: String(s.jsLib).trim(), kind: 'jsLib' });
      // Some jsLib comments also embed snippets; only the jsLib program itself is measured here.
    }
    for (const top of ['searchUrl', 'exploreUrl']) {
      if (typeof s[top] === 'string') extractFromText(s[top], 'rule', found);
    }
    for (const g of ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent']) {
      const r = s[g];
      if (!r || typeof r !== 'object') continue;
      for (const v of Object.values(r)) {
        if (typeof v === 'string') extractFromText(v, 'rule', found);
      }
    }
    for (const item of found) {
      if (!item.code) continue;
      sourcesWithScripts.add(si);
      const hash = crypto.createHash('sha256').update(item.code).digest('hex').slice(0, 16);
      if (!snippets.has(hash)) snippets.set(hash, { hash, code: item.code, kind: item.kind, sources: new Set() });
      snippets.get(hash).sources.add(si);
    }
  }

  const list = [...snippets.values()];
  const details = [];
  for (const item of list) {
    const n = nodeCanCompile(item.code);
    details.push({ ...item, node: n });
  }

  const jvm = await new JvmClient({ allowPrivate: false }).start();
  try {
    const BATCH = 100;
    for (let i = 0; i < details.length; i += BATCH) {
      const chunk = details.slice(i, i + BATCH);
      const res = await jvm.parseBatch(chunk.map((d) => ({ key: d.hash, code: d.code })));
      for (const r of res) {
        const d = details.find((x) => x.hash === r.key);
        if (d) d.jvm = r.ok ? { ok: true } : { ok: false, error: r.error || 'syntax error' };
      }
    }
  } finally {
    jvm.close();
  }

  const summary = {
    timestamp: new Date().toISOString(),
    node: process.version,
    rhino: '1.9.3',
    sourcesFile: 'sources/full-670-normalized.json',
    sourcesTotal: sources.length,
    sourcesWithJs: sourcesWithScripts.size,
    jsLibSources: jsLibSources.size,
    jsLibBlocks: jsLibCount,
    uniqueSnippets: details.length,
    snippets: {
      nodeOk: details.filter((d) => d.node.ok).length,
      nodeFail: details.filter((d) => !d.node.ok).length,
      rhinoOk: details.filter((d) => d.jvm && d.jvm.ok).length,
      rhinoFail: details.filter((d) => !d.jvm || !d.jvm.ok).length,
    },
    byKind: {},
    sourceCoverage: {
      nodeAllOk: 0, rhinoAllOk: 0, bothAllOk: 0,
      nodeAffected: 0, rhinoAffected: 0, bothAffected: 0, nodeOnlyAffected: 0, rhinoOnlyAffected: 0,
    },
    snippetOverlap: { bothOk: 0, nodeOnlyOk: 0, rhinoOnlyOk: 0, bothFail: 0 },
    rhinoFailBuckets: {},
    rhinoTopErrors: {},
  };
  const kinds = ['rule', 'jsLib'];
  for (const k of kinds) {
    const arr = details.filter((d) => d.kind === k);
    summary.byKind[k] = {
      total: arr.length,
      nodeOk: arr.filter((d) => d.node.ok).length,
      rhinoOk: arr.filter((d) => d.jvm && d.jvm.ok).length,
      rhinoFail: arr.filter((d) => !d.jvm || !d.jvm.ok).length,
    };
  }
  const nodeFailSnippets = new Set(details.filter((d) => !d.node.ok).map((d) => d.hash));
  const rhinoFailSnippets = new Set(details.filter((d) => !d.jvm || !d.jvm.ok).map((d) => d.hash));
  for (const si of sourcesWithScripts) {
    const mine = details.filter((d) => d.sources.has(si));
    const nodeAll = mine.every((d) => d.node.ok);
    const rhinoAll = mine.every((d) => d.jvm && d.jvm.ok);
    if (nodeAll) summary.sourceCoverage.nodeAllOk++;
    if (rhinoAll) summary.sourceCoverage.rhinoAllOk++;
    if (nodeAll && rhinoAll) summary.sourceCoverage.bothAllOk++;
    if (!rhinoAll) summary.sourceCoverage.rhinoAffected++;
    if (!nodeAll) summary.sourceCoverage.nodeAffected++;
    if (!nodeAll && !rhinoAll) summary.sourceCoverage.bothAffected++;
    if (!nodeAll && rhinoAll) summary.sourceCoverage.nodeOnlyAffected++;
    if (nodeAll && !rhinoAll) summary.sourceCoverage.rhinoOnlyAffected++;
  }
  for (const d of details) {
    const nOk = d.node.ok;
    const rOk = !!(d.jvm && d.jvm.ok);
    if (nOk && rOk) summary.snippetOverlap.bothOk++;
    else if (nOk && !rOk) summary.snippetOverlap.nodeOnlyOk++;
    else if (!nOk && rOk) summary.snippetOverlap.rhinoOnlyOk++;
    else summary.snippetOverlap.bothFail++;
  }
  for (const d of details) {
    if (!d.jvm || !d.jvm.ok) {
      const errs = normalizeErr(d.jvm && d.jvm.error);
      summary.rhinoTopErrors[errs] = (summary.rhinoTopErrors[errs] || 0) + 1;
      for (const b of rhinoFeatureBucket(d.code)) summary.rhinoFailBuckets[b] = (summary.rhinoFailBuckets[b] || 0) + 1;
    }
  }
  summary.rhinoFailBuckets = Object.fromEntries(Object.entries(summary.rhinoFailBuckets).sort((a, b) => b[1] - a[1]));
  summary.rhinoTopErrors = Object.entries(summary.rhinoTopErrors).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([error, count]) => ({ error, count }));
  summary.nodeFailSnippets = nodeFailSnippets.size;
  summary.rhinoFailSnippets = rhinoFailSnippets.size;
  summary.nodeFailBuckets = {};
  summary.nodeTopErrors = {};
  for (const d of details) {
    if (!d.node.ok) {
      for (const b of rhinoFeatureBucket(d.code)) summary.nodeFailBuckets[b] = (summary.nodeFailBuckets[b] || 0) + 1;
      if (/\{\{/.test(d.code)) summary.nodeFailBuckets['template-placeholder'] = (summary.nodeFailBuckets['template-placeholder'] || 0) + 1;
      if (/##/.test(d.code)) summary.nodeFailBuckets['legado-replace-suffix'] = (summary.nodeFailBuckets['legado-replace-suffix'] || 0) + 1;
      const e = normalizeErr(d.node.error);
      summary.nodeTopErrors[e] = (summary.nodeTopErrors[e] || 0) + 1;
    }
  }
  summary.nodeTopErrors = Object.entries(summary.nodeTopErrors).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([error, count]) => ({ error, count }));

  const outDir = path.resolve(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'corpus-results.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
