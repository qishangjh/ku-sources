'use strict';
/**
 * 单条书源「重新抓取网页 + 修复规则」。
 * 设计原则：保留书源身份（bookSourceUrl / bookSourceType）与元信息（名称、分组、启用、排序等）；
 * 产出两种策略候选供择优/选择：
 *  - conservative（保守修复）：只补空字段与上次受损环节中可信的草稿规则，尽量不覆盖已有规则；
 *  - refresh（重抓替换）：命中已验证站点模板或全量接受重抓草稿。
 * 按保守优先依次校验，第一个通过的候选写库；全不通过则不写库，把候选交还用户微调。
 */
const { extractFromInput } = require('../mvp/src/extract');
const { checkSource, validateS0, failedStages } = require('../mvp/src/check');
const { buildPrompt, assertNoPlaintextSecrets, redactDeep } = require('../mvp/src/prompt');
const { makeLogMd } = require('../mvp/src/log');
const { isSuccess } = require('../db/store');

const RULE_FIELDS = [
  { key: 'searchUrl', stage: 'search' },
  { key: 'ruleSearch', stage: 'search' },
  { key: 'ruleBookInfo', stage: 'info' },
  { key: 'ruleToc', stage: 'toc' },
  { key: 'ruleContent', stage: 'content' },
  { key: 'exploreUrl', stage: 'discovery' },
  { key: 'ruleExplore', stage: 'discovery' },
];

const LABEL_TO_STAGE = [
  [/搜索/, 'search'], [/发现/, 'discovery'], [/目录/, 'toc'],
  [/正文/, 'content'], [/详情/, 'info'],
];
const STAGE_LABELS = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
const ERROR_KIND_LABELS = {
  CONTRACT_INVALID: '结构失效', CSS_TOKEN_MISS: '规则未命中', JS_RUNTIME_REQUIRED: '需客户端实测',
  JS_SANDBOX_NETWORK_BLOCKED: '脚本联网被拦截', READ_TIMEOUT: '读取超时', UNREACHABLE: '无法连接',
  PARTIAL_CHAIN: '部分链路失败', CONTENT_EMPTY: '正文为空', TOC_EMPTY: '目录为空',
  EMPTY_SEARCH_RESULT: '搜索词无匹配结果',
};
function candidateFailure(result) {
  const r = result || {};
  const keys = Array.isArray(r.failed_stages) ? r.failed_stages : failedStages(r.stage_matrix || {});
  const failed_stages = keys.map((k) => STAGE_LABELS[k] || k);
  const kind = r.error_kind || r.verdict || '';
  const label = ERROR_KIND_LABELS[kind] || kind || '未通过';
  const error_label = failed_stages.length ? `${label}（${failed_stages.join('、')}）` : label;
  return { failed_stages, error_label };
}

const STRATEGIES = [
  { key: 'conservative', label: '保守修复', hint: '只补空字段与上次失败环节的可信规则，尽量保留原规则' },
  { key: 'refresh', label: '重抓替换', hint: '优先采用站点模板或整页重抓提取的规则' },
];

function isBlank(v) {
  if (v === null || v === undefined || v === '') return true;
  if (typeof v === 'object' && !Array.isArray(v)) return Object.values(v).every(isBlank);
  return false;
}

/** 保守模式下，只接受看起来不像占位符的草稿规则。 */
function looksCredible(key, value) {
  if (isBlank(value)) return false;
  if (key === 'searchUrl') return /\{\{key\}\}|\{\{keys\}\}/i.test(String(value));
  if (key === 'ruleSearch' && value && typeof value === 'object') {
    return Boolean(value.bookList && !/:\s*lt\(/i.test(String(value.bookList)) && value.bookUrl);
  }
  if (key === 'ruleToc' && value && typeof value === 'object') return Boolean(value.chapterList);
  if (key === 'ruleContent' && value && typeof value === 'object') return Boolean(value.content);
  return true;
}

/** 从上次校验报告与失败标签推断受损环节。 */
function stagesFromRow(row) {
  const r = (row && row.result) || {};
  const out = new Set();
  for (const k of (Array.isArray(r.failed_stages) ? r.failed_stages : [])) out.add(k);
  for (const k of failedStages(r.stage_matrix || {})) out.add(k);
  const text = [row && row.error_label, (row && row.group_name) || '', r.error_kind || ''].filter(Boolean).join(' ');
  for (const [re, stage] of LABEL_TO_STAGE) if (re.test(text)) out.add(stage);
  return out;
}

/** 以原书源为基生成指定策略的候选；返回候选书源与替换明细。 */
function mergeRepairCandidate(original, draft, info, failed = new Set(), mode = 'conservative') {
  const candidate = JSON.parse(JSON.stringify(original));
  const replaced = [];
  const templated = Boolean(info && info.template) && mode === 'refresh';
  for (const { key, stage } of RULE_FIELDS) {
    const next = draft && draft[key];
    if (isBlank(next)) continue;
    const blank = isBlank(candidate[key]);
    const damaged = failed.has(stage);
    const credible = looksCredible(key, next);
    let reason = '';
    if (blank) reason = '字段为空';
    else if (templated) reason = '命中已验证站点模板';
    else if (mode === 'refresh' && damaged) reason = '上次该环节失败（重抓替换）';
    else if (mode === 'conservative' && damaged && credible) reason = '上次该环节失败（可信草稿）';
    if (!reason) continue;
    if (JSON.stringify(candidate[key]) === JSON.stringify(next)) continue;
    replaced.push({
      field: key, stage, reason,
      before: redactDeep(String(JSON.stringify(candidate[key] ?? '') || '（空）')).slice(0, 160),
      after: redactDeep(String(JSON.stringify(next) || '（空）')).slice(0, 160),
    });
    candidate[key] = JSON.parse(JSON.stringify(next));
  }
  // 零替换时不写自动修复注释，避免「修复健康源」凭空刷新书源与成功时间
  if (replaced.length) {
    const note = (info && info.notes && info.notes[0]) || '重新抓取网页生成候选规则';
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const oldComment = String(candidate.bookSourceComment || '').split(/\r?\n/)
      .filter((line) => !/^\s*\/\/\s*Error:/i.test(line) && !/^\[自动修复 /.test(line)).join('\n').trim();
    const changed = replaced.map((x) => x.field).join('、');
    const line = `[自动修复 ${stamp} · ${mode === 'conservative' ? '保守修复' : '重抓替换'}] 重抓网页；${changed}；${redactDeep(String(note)).slice(0, 200)}`;
    candidate.bookSourceComment = [oldComment, line].filter(Boolean).join('\n');
  }
  return { candidate, replaced };
}

/** 生成两种策略候选（不触发校验）。 */
function buildRepairCandidates(original, draft, info, failed) {
  return STRATEGIES.map((s) => {
    const built = mergeRepairCandidate(original, draft, info, failed, s.key);
    return { key: s.key, label: s.label, hint: s.hint, candidate: built.candidate, replaced: built.replaced };
  });
}

/** 修复单条书源：重抓网页 → 按保守/重抓两种策略生成候选 → 校验 → 第一个通过的写库。 */
async function repairSource({ store, id, url, scriptProbe = false, apply = true, timeoutMs = 15000, onProgress = null, signal = null }) {
  const progress = (phase, detail = '') => { try { if (onProgress) onProgress(phase, detail); } catch (_) {} };
  const aborted = () => Boolean(signal && signal.aborted);
  const row = store.get(Number(id));
  if (!row) return { ok: false, reason: 'NOT_FOUND', message: '书源不存在', id };
  const original = JSON.parse(JSON.stringify(row.source));
  const targetUrl = String(url || original.bookSourceUrl || '').trim();
  if (!targetUrl) return { ok: false, reason: 'NO_URL', message: '书源没有 bookSourceUrl，无法重抓', id, original, candidates: [], saved_to_library: false };

  progress('fetch', '正在重新抓取站点页面…');
  let info;
  try {
    info = await extractFromInput({ url: targetUrl, useTemplate: true, signal });
  } catch (e) {
    if (aborted()) return { ok: false, site_reachable: false, reason: 'CANCELLED', message: '修复已取消', id, original, candidates: [], saved: null, saved_to_library: false, result: null };
    return {
      ok: false, site_reachable: false, reason: 'FETCH_FAILED',
      message: '重新抓取网页失败：' + String(e.message || e).slice(0, 200),
      id, original, candidate: null, candidates: [], replaced: [], saved: null, saved_to_library: false, result: null,
    };
  }
  if (aborted()) return { ok: false, site_reachable: true, reason: 'CANCELLED', message: '修复已取消', id, original, candidates: [], saved: null, saved_to_library: false, result: null };

  progress('candidates', '正在生成修复候选…');
  const failed = stagesFromRow(row);
  const candidates = buildRepairCandidates(original, info.draft || {}, info, failed);
  const base = {
    id, site_reachable: true, template: info.template || null, notes: info.notes || [],
    original, candidates, candidate: candidates[0].candidate, replaced: candidates[0].replaced,
    saved: null, saved_to_library: false, result: null, s0_errors: [],
  };
  const checkOpts = {
    timeoutMs: Math.min(30000, Math.max(1000, Number(timeoutMs) || 15000)),
    scriptProbe: scriptProbe === true,
    signal,
  };
  const evaluated = [];
  let chosen = null;
  for (const c of candidates) {
    if (aborted()) return { ok: false, site_reachable: true, reason: 'CANCELLED', message: '修复已取消', id, original, candidates: evaluated, saved: null, saved_to_library: false, result: null };
    progress('validate', `正在校验候选：${c.label}…`);
    const s0 = validateS0(c.candidate);
    const result = s0.length
      ? {
          verdict: 'invalid', disposition: 'QUARANTINE', error_kind: 'CONTRACT_INVALID', authoritative: true,
          stage_matrix: {}, all_four_pass: false, kuyue_groups: [], sandbox_events: [], steps: [],
          log: [{ at: new Date().toISOString(), phase: 'S0', message: '契约校验失败: ' + s0.join('; ') }],
          evidence: [], checked_at: new Date().toISOString(), duration_ms: 0, s0_errors: s0,
        }
      : await checkSource(c.candidate, checkOpts);
    if (aborted()) return { ok: false, site_reachable: true, reason: 'CANCELLED', message: '修复已取消', id, original, candidates: evaluated, saved: null, saved_to_library: false, result: null };
    const ok = isSuccess(result);
    const ev = {
      key: c.key, label: c.label, hint: c.hint, candidate: c.candidate,
      replaced: c.replaced, result, ok, s0_errors: s0, chosen: false,
      ...candidateFailure(result),
    };
    evaluated.push(ev);
    if (ok) { chosen = ev; break; }
  }
  const winner = chosen || evaluated[0];
  const out = {
    ...base, candidates: evaluated, candidate: winner.candidate, replaced: winner.replaced,
    result: winner.result, s0_errors: winner.s0_errors,
    failed_stages: winner.failed_stages, error_label: winner.error_label,
  };
  if (chosen && !chosen.replaced.length && JSON.stringify(chosen.candidate) === JSON.stringify(original)) {
    out.ok = true;
    out.reason = 'NO_CHANGE';
    out.saved_to_library = false;
    out.message = '站点可达且原规则已可用，无需写库（未刷新成功时间）';
    return out;
  }
  if (chosen && apply !== false) {
    try {
      const logMd = makeLogMd(chosen.candidate, chosen.result, info.notes || []);
      const promptMd = buildPrompt({ source: chosen.candidate, result: chosen.result, extractNotes: info.notes || [] });
      assertNoPlaintextSecrets(logMd);
      store.withTransaction(() => {
        store.updateSource(id, chosen.candidate);
        store.recordValidation(id, chosen.result, { logMd, promptMd, failGroup: '' });
      });
      chosen.chosen = true;
      out.saved = store.get(id);
      out.saved_to_library = true;
      out.ok = true;
      out.chosen_strategy = chosen.key;
      out.message = `修复成功（${chosen.label}），替换 ${chosen.replaced.length} 项规则并写库`;
    } catch (e) {
      out.ok = false;
      out.saved_to_library = false;
      out.reason = 'SAVE_FAILED';
      out.message = '修复候选校验通过，但写库失败：' + String(e.message || e).slice(0, 200);
    }
  } else if (chosen) {
    out.ok = true;
    out.chosen_strategy = chosen.key;
    out.reason = 'PREVIEW_ONLY';
    out.message = `修复候选（${chosen.label}）已通过校验（未写库）`;
  } else {
    out.ok = false;
    out.reason = winner.result && winner.result.error_kind ? winner.result.error_kind : 'VALIDATION_FAILED';
    out.message = '重抓成功，但两种修复候选均未通过校验，请在弹窗中选择候选载入编辑器微调';
  }
  return out;
}

module.exports = { repairSource, buildRepairCandidates, mergeRepairCandidate, stagesFromRow, isBlank, looksCredible, RULE_FIELDS, STRATEGIES };
