#!/usr/bin/env node
'use strict';
/**
 * Single-source MVP CLI:
 *   node cli.js --url <webpage>            # extract draft -> validate -> log -> AI prompt
 *   node cli.js --source <source.json>     # validate uploaded source -> log -> AI prompt
 *   node cli.js --url <webpage> --use-extracted
 */
const fs = require('node:fs');
const path = require('node:path');
const { extractFromInput } = require('./extract');
const { buildCandidates } = require('./candidates');
const { checkSource, validateS0 } = require('./check');
const { buildPrompt } = require('./prompt');

function arg(name, def = '') {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

async function main() {
  const outDir = path.resolve(arg('out', path.join(__dirname, '..', 'out')));
  fs.mkdirSync(outDir, { recursive: true });
  const url = arg('url');
  const sourceFile = arg('source');
  let source = null;
  let extractInfo = null;
  let pool = null;
  const timeoutMs = Number(arg('timeout', 10000));

  if (sourceFile) {
    const parsed = JSON.parse(fs.readFileSync(sourceFile, 'utf-8'));
    source = Array.isArray(parsed) ? parsed[0] : parsed;
  } else if (url) {
    const strategy = ['auto', 'extract', 'library'].includes(arg('strategy', 'auto')) ? arg('strategy', 'auto') : 'auto';
    const lookup = (strategy === 'auto' || strategy === 'library')
      ? (() => {
        const { LibraryStore } = require('../../db/store');
        const { lookupCandidateSources } = require('../../db/candidateLookup');
        const store = new LibraryStore();
        return {
          lookup: (u, o) => lookupCandidateSources(store, u, o),
          close: () => store.close(),
        };
      })()
      : null;
    try {
      pool = await buildCandidates({ url, strategy, timeoutMs, lookup: lookup && lookup.lookup });
    } finally { lookup && lookup.close(); }
    const selected = pool.candidates.find((c) => c.id === pool.selected);
    source = selected ? selected.source : null;
    if (!source) { console.error('未产出任何候选书源'); process.exit(1); }
    extractInfo = { notes: pool.notes, template: 'generic' };
  } else {
    console.error('用法: node cli.js --url <网页URL> | --source <单条书源.json> [--strategy auto|extract|library] [--use-extracted]');
    process.exit(2);
  }

  // if user uploaded a source AND gave a URL, optionally use the URL as reference page
  if (sourceFile && url) source.source_url = url;
  if (extractInfo) source.source_url = extractInfo.sourceUrl;

  const s0 = validateS0(source);
  const result = s0.length
    ? { verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true, stage_matrix: {}, all_four_pass: false, kuyue_groups: [], kuyue_invalid_group_names: [], sandbox_events: [], steps: [], log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }], evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0 }
    : await checkSource(source, { timeoutMs, scriptProbe: process.argv.includes('--script-probe') });
  result.source_url = source.source_url || source.bookSourceUrl;

  const prompt = buildPrompt({ source, result, extractNotes: extractInfo ? extractInfo.notes : [], scope: arg('scope', 'full'), goal: arg('goal', '') });
  const logMd = [
    '# 单条书源校验日志',
    '',
    `- 书源：${source.bookSourceName || '<未命名>'} | ${source.bookSourceUrl || ''}`,
    `- 时间：${result.checked_at} ｜ 耗时：${result.duration_ms}ms`,
    `- 结论：${result.verdict} / ${result.disposition} ｜ all_four_pass=${result.all_four_pass}`,
    `- 酷阅诊断分组：${(result.kuyue_groups || []).join('、') || '无'}`,
    extractInfo ? `- 网页提取说明：${extractInfo.notes.join('；')}` : '',
    '',
    '## 逐环节日志',
    ...(result.log || []).map((x) => `- [${x.at}] ${x.phase}: ${x.message}`),
    '',
    '## 五列矩阵',
    '| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |',
    '|---|---|---|---:|---|',
    ...['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
      const c = (result.stage_matrix || {})[k] || {};
      return `| ${k} | ${c.status || '-'} | ${c.error_kind || '-'} | ${c.latency_ms || 0} | ${c.reason || '-'} |`;
    }),
  ].filter((x) => x !== '').join('\n') + '\n';

  fs.writeFileSync(path.join(outDir, 'source.json'), JSON.stringify(source, null, 2) + '\n', 'utf-8');
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(result, null, 2) + '\n', 'utf-8');
  fs.writeFileSync(path.join(outDir, 'log.md'), logMd, 'utf-8');
  fs.writeFileSync(path.join(outDir, 'prompt.md'), prompt + '\n', 'utf-8');

  console.log(JSON.stringify({
    source: source.bookSourceName,
    template: extractInfo ? (extractInfo.template || 'generic') : 'uploaded',
    url: source.bookSourceUrl,
    verdict: result.verdict,
    disposition: result.disposition,
    all_four_pass: result.all_four_pass,
    duration_ms: result.duration_ms,
    stage_matrix: result.stage_matrix,
    kuyue_groups: result.kuyue_groups,
    ...(pool ? {
      strategy: pool.strategy,
      selected: pool.selected,
      selected_reason: pool.selected_reason,
      recommended_ids: pool.recommended_ids,
      candidates: pool.candidates.map((c) => ({
        id: c.id, origin: c.origin, origin_label: c.origin_label,
        name: c.name, library_id: c.library_id,
        verdict: c.check && c.check.verdict, disposition: c.check && c.check.disposition,
        all_four_pass: c.check && c.check.all_four_pass,
        passed_stages: c.check && c.check.passed_stages,
        request_count: c.check && c.check.request_count,
        duration_ms: c.check && c.check.duration_ms,
        budget_exceeded: c.budget_exceeded,
      })),
    } : {}),
    outputs: ['source.json', 'report.json', 'log.md', 'prompt.md'].map((f) => path.join(outDir, f)),
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
