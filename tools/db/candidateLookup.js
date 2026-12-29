'use strict';
/**
 * 书源制作候选池的轻量查库层（A 精确复用 / B 相似框架）。
 * 复用 listForFilter 的轻量列投影，避免全量解析 682 条 source_json；
 * 只对少量命中的行按 id 取完整书源。
 */
const { hostOf, findSimilar, normalizeRoot, normName, similarity } = require('./dedupe');

function ruleCompleteness(source) {
  if (!source || typeof source !== 'object') return 0;
  const topKeys = ['searchUrl', 'exploreUrl', 'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore'];
  let count = 0;
  for (const k of topKeys) {
    const v = source[k];
    if (typeof v === 'string') { if (v.trim()) count++; }
    else if (v && typeof v === 'object') {
      count += Object.values(v).filter((x) => x !== '' && x !== null && x !== undefined
        && !(typeof x === 'object' && !Object.keys(x).length)).length;
    }
  }
  return count;
}

function validatedAtMs(row) {
  if (Number.isFinite(row.last_validated_at_ms) && row.last_validated_at_ms !== null) return row.last_validated_at_ms;
  const t = Date.parse(row.last_validated_at || '');
  return Number.isFinite(t) ? t : 0;
}

function isUsable(row) {
  return Boolean(row && (row.successful || row.disposition === 'ENABLE'));
}

/** 真正的主域（跨子域），如 www.faloo.com / wap.faloo.com → faloo.com */
function registrableRoot(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length < 2) return '';
  const last2 = parts.slice(-2).join('.');
  const last3 = parts.slice(-3).join('.');
  if (/^(com|net|org|gov|edu|co)\.(cn|uk|hk|tw|jp|kr)$/.test(last2) && parts.length >= 3) return last3;
  return last2;
}

/**
 * @param {LibraryStore} store
 * @param {string} url 用户输入网址
 * @param {{title?:string, threshold?:number, exactLimit?:number, similarLimit?:number}} opts
 */
function lookupCandidateSources(store, url, { title = '', threshold = 0.7, exactLimit = 6, similarLimit = 5 } = {}) {
  const rows = store.listForFilter();
  const inHost = hostOf(url);
  const inRoot = normalizeRoot(url);
  const inRegRoot = registrableRoot(inHost);
  const inName = normName(title);
  const sourceCache = new Map();
  const getSource = (id) => {
    if (!sourceCache.has(id)) {
      const row = store.get(id);
      sourceCache.set(id, row && row.source ? row.source : null);
    }
    return sourceCache.get(id);
  };

  // A 精确复用：只认同 host；按 §4.2 排序（成功/ENABLE → 最近校验通过 → 规则完整度）
  const exact = rows.filter((r) => inHost && hostOf(r.url) === inHost).map((r) => ({
    id: r.id, name: r.name, url: r.url,
    successful: Boolean(r.successful), disposition: r.disposition || '',
    last_validated_at: r.last_validated_at || null,
    protected: r.last_validated_at_ms !== null && r.last_validated_at_ms !== undefined,
    rule_completeness: ruleCompleteness(getSource(r.id)),
    source: getSource(r.id),
  })).sort((a, b) => {
    const as = (a.successful ? 2 : 0) + (a.disposition === 'ENABLE' ? 1 : 0);
    const bs = (b.successful ? 2 : 0) + (b.disposition === 'ENABLE' ? 1 : 0);
    if (as !== bs) return bs - as;
    const at = validatedAtMs(rows.find((r) => r.id === a.id));
    const bt = validatedAtMs(rows.find((r) => r.id === b.id));
    if (at !== bt) return bt - at;
    return b.rule_completeness - a.rule_completeness || a.id - b.id;
  }).filter((x) => x.source).slice(0, exactLimit);

  // B 相似框架：轻量预筛后按 id 取完整书源，再跑权威 findSimilar（threshold 默认 0.7）
  const exactIds = new Set(exact.map((x) => x.id));
  const pre = rows.filter((r) => {
    if (exactIds.has(r.id) || !isUsable(r)) return false;
    if (inRoot && normalizeRoot(r.url) === inRoot) return true;
    if (inRegRoot && registrableRoot(hostOf(r.url)) === inRegRoot) return true;
    if (inName && similarity(normName(r.name), inName) >= threshold) return true;
    return false;
  }).slice(0, 80);
  const input = { name: title, url, type: 0 };
  const items = pre.map((r) => ({ ...r, source: getSource(r.id) })).filter((x) => x.source);
  const matched = new Map(findSimilar(input, items, { threshold, limit: similarLimit })
    .filter(({ item }) => isUsable(item))
    .map((m) => [m.item.id, m]));
  // findSimilar 的 exact_root 是 origin+pathname，跨子域同根域需在此显式补入（§9.1 已定方案）
  for (const item of items) {
    if (matched.has(item.id) || !isUsable(item)) continue;
    if (inRegRoot && registrableRoot(hostOf(item.url)) === inRegRoot) {
      matched.set(item.id, { item, reasons: ['same_root_domain'], score: 95 });
    }
  }
  const similar = [...matched.values()]
    .sort((a, b) => b.score - a.score || a.item.id - b.item.id)
    .slice(0, similarLimit)
    .map(({ item, reasons, score }) => {
      const skeleton = JSON.parse(JSON.stringify(item.source));
      skeleton.bookSourceUrl = url;
      return {
        id: item.id, name: item.name, url: item.url,
        successful: Boolean(item.successful), disposition: item.disposition || '',
        protected: item.last_validated_at_ms !== null && item.last_validated_at_ms !== undefined,
        reasons, score,
        source: skeleton,
        replaced_fields: ['bookSourceUrl'],
      };
    });

  return { exact, similar, scanned: rows.length, preselected: pre.length };
}

module.exports = { lookupCandidateSources, ruleCompleteness, isUsable, registrableRoot };
