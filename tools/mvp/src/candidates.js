'use strict';
/**
 * 书源制作候选池（M1）：A 库内精确复用 / B 相似框架参考 / C 现场提取。
 * 所有候选都跑同一套 checkSource 校验与预算，推荐最优但不覆盖用户选择；
 * 本模块只返回校验结果，不写库（写库仍走既有的 /api/validate 或 /api/library/*）。
 */
const { extractFromInput } = require('./extract');
const { checkSource, validateS0 } = require('./check');
const { redactUrl } = require('./urlGuard');

const STAGE_KEYS = ['search', 'discovery', 'info', 'toc', 'content'];
const ORIGIN_LABELS = { A: '库内精确复用', B: '相似框架参考', C: '现场提取' };
const STRUCTURAL_ERRORS = new Set([
  'TEMPLATE_UNRESOLVABLE', 'INVALID_URL', 'CONTRACT_INVALID', 'URL_GUARD_BLOCKED',
  'CHECK_FAILED', 'JS_SANDBOX_PAYLOAD_LIMIT',
]);

function invalidResult(source, s0, message) {
  return {
    verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
    stage_matrix: {}, all_four_pass: false, kuyue_groups: [], kuyue_invalid_group_names: [],
    sandbox_events: [], steps: [],
    log: [{ at: new Date().toISOString(), phase: 'S0', message: message || ('契约校验失败: ' + s0.join('; ')) }],
    evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0,
  };
}

function summarizeCheck(result) {
  const matrix = result.stage_matrix || {};
  const stages = STAGE_KEYS.map((k) => {
    const c = matrix[k] || {};
    return { stage: k, status: c.status || 'skipped', error_kind: c.error_kind || null, reason: c.reason || '', latency_ms: c.latency_ms || 0 };
  });
  const errorKinds = [...new Set([
    ...(result.s0_errors ? ['CONTRACT_INVALID'] : []),
    ...stages.map((s) => s.error_kind).filter(Boolean),
    ...(result.error_kind ? [result.error_kind] : []),
  ])];
  return {
    verdict: result.verdict || 'unknown',
    disposition: result.disposition || 'REVIEW',
    all_four_pass: Boolean(result.all_four_pass),
    stages,
    passed_stages: stages.filter((s) => s.status === 'passed').length,
    structural_errors: errorKinds.filter((k) => STRUCTURAL_ERRORS.has(k)).length,
    error_kinds: errorKinds,
    failed_reasons: stages.filter((s) => s.status === 'failed' || s.status === 'needs_client_test')
      .map((s) => `${s.stage}: ${s.reason || s.error_kind || '未知'}`),
    request_count: (result.evidence || []).filter((e) => e && e.url).length,
    duration_ms: result.duration_ms || 0,
    checked_at: result.checked_at || new Date().toISOString(),
    sandbox_events: (result.sandbox_events || []).length,
  };
}

async function validateCandidate(candidate, { checkFn = checkSource, timeoutMs = 10000 } = {}) {
  const started = Date.now();
  const s0 = validateS0(candidate.source);
  let result;
  if (s0.length) result = invalidResult(candidate.source, s0);
  else {
    try { result = await checkFn(candidate.source, { timeoutMs }); }
    catch (e) {
      result = invalidResult(candidate.source, [], '校验执行失败：' + String(e.message || e));
      result.error_kind = 'CHECK_FAILED';
    }
  }
  const summary = summarizeCheck(result);
  if (!summary.duration_ms) summary.duration_ms = Date.now() - started;
  return summary;
}

const rankOf = (c) => [
  c.check.all_four_pass ? 1 : 0,
  c.check.passed_stages,
  -c.check.structural_errors,
].join(':');

/** 推荐最优候选（修订口径：门禁与通过环节优先；同分库内复用优先；仍同分并列展示） */
function recommendCandidates(candidates) {
  const pool = candidates.filter((c) => !c.budget_exceeded && c.check);
  if (!pool.length) return { selected: null, selected_reason: '无可用候选', recommended_ids: [], tied: false };
  const bestKey = pool.reduce((best, c) => {
    const k = rankOf(c);
    const bk = best.split(':').map(Number);
    const ck = k.split(':').map(Number);
    for (let i = 0; i < 3; i++) if (ck[i] !== bk[i]) return ck[i] > bk[i] ? k : best;
    return best;
  }, rankOf(pool[0]));
  let best = pool.filter((c) => rankOf(c) === bestKey);
  const exact = best.filter((c) => c.origin === 'A');
  if (exact.length) best = exact;
  const first = best[0];
  const reasons = [
    `all_four_pass=${first.check.all_four_pass}`,
    `${first.check.passed_stages}/5 环节通过`,
    `${first.check.structural_errors} 个结构化错误`,
  ];
  if (exact.length) reasons.push('同分优先库内复用源');
  if (best.length > 1) reasons.push(`与 ${best.slice(1).map((c) => c.id).join('、')} 并列，请人工选择`);
  return {
    selected: first.id,
    selected_reason: reasons.join('；'),
    recommended_ids: best.map((c) => c.id),
    tied: best.length > 1,
  };
}

/**
 * 组装 A/B/C 候选池并执行统一校验。
 * @param {{url:string, html?:string, lookup?:Function, strategy?:'auto'|'extract'|'library',
 *          extractFn?:Function, checkFn?:Function, timeoutMs?:number, maxCandidates?:number}} opts
 */
async function buildCandidates({
  url = '', html = '', lookup = null, strategy = 'auto',
  extractFn = extractFromInput, checkFn = checkSource,
  timeoutMs = 10000, maxCandidates = 8,
} = {}) {
  const candidates = [];
  const notes = [];
  const originCounts = { A: 0, B: 0, C: 0 };
  let lookupMeta = null;
  let extractInfo = null;

  const push = (origin, data) => {
    originCounts[origin]++;
    candidates.push({
      id: origin === 'C' ? 'C' : `${origin}-${originCounts[origin]}`,
      origin,
      origin_label: ORIGIN_LABELS[origin],
      library_id: data.library_id ?? null,
      protected: Boolean(data.protected),
      name: data.name || '',
      url: data.url || url,
      source: data.source,
      notes: data.notes || [],
      reasons: data.reasons || [],
      score: data.score ?? null,
      replaced_fields: data.replaced_fields || [],
      budget_exceeded: false,
      check: null,
    });
  };

  if (strategy !== 'extract' && lookup && url) {
    const found = await lookup(url, { threshold: 0.7 }) || {};
    lookupMeta = { scanned: found.scanned || 0, preselected: found.preselected || 0 };
    for (const row of found.exact || []) {
      push('A', {
        ...row, library_id: row.id,
        notes: [`复用书源库同 host 成功源 #${row.id}（${row.name}），已按统一口径重新校验`],
      });
    }
    for (const row of found.similar || []) {
      push('B', {
        ...row, library_id: row.id,
        notes: [`以相似源 #${row.id}（${row.name}）为骨架，仅替换 bookSourceUrl，已按统一口径重新校验`],
      });
    }
  }

  if (strategy !== 'library') {
    try {
      const info = await extractFn({ url, html, useTemplate: false });
      if (info && info.draft) {
        push('C', {
          name: info.title || '',
          source: info.draft,
          notes: info.notes || [],
        });
        extractInfo = {
          charset: info.charset || '',
          title: info.title || '',
          jsonApi: Boolean(info.jsonApi),
          formMethod: info.formMethod || 'GET',
          sourceUrl: redactUrl(url),
        };
        notes.push(...(info.notes || []));
      }
    } catch (e) {
      notes.push('现场提取失败：' + String(e.message || e));
    }
  }

  const active = candidates.slice(0, Math.max(1, maxCandidates));
  const overflow = candidates.slice(active.length);
  for (const c of overflow) c.budget_exceeded = true;
  await Promise.all(active.map(async (c) => { c.check = await validateCandidate(c, { checkFn, timeoutMs }); }));
  const rec = recommendCandidates(candidates);
  return {
    candidates,
    selected: rec.selected,
    selected_reason: rec.selected_reason,
    recommended_ids: rec.recommended_ids,
    tied: rec.tied,
    notes,
    lookup_meta: lookupMeta,
    extract_info: extractInfo,
    strategy,
  };
}

module.exports = {
  buildCandidates, validateCandidate, recommendCandidates, summarizeCheck,
  STAGE_KEYS, ORIGIN_LABELS,
};
