'use strict';
/**
 * 重复 / 相似书源检测（纯离线，不发起网络请求）。
 * 识别四类：
 *   exact_root   同根 URL（去 #/## 后缀与尾斜杠）——其中仅靠 #/## 后缀区分的为「同根键碰撞」，按项目设计保留
 *   same_rules   搜索/列表/目录/正文规则签名一致且同域或同名
 *   similar_url  同域且 URL 相似度 ≥ threshold
 *   similar_name 同类型且名称相似度 ≥ threshold 且同域
 * 每组选一条「质量最高」的保留（已校验成功优先、字段更多优先、先入库优先），其余作建议删除项。
 */

function normalizeRoot(url) {
  try {
    const u = new URL(String(url || ''));
    return u.origin + u.pathname.replace(/\/+$/, '').toLowerCase();
  } catch (_) {
    return String(url || '').split('#')[0].replace(/\/+$/, '').toLowerCase();
  }
}
function hostOf(url) {
  try { return new URL(String(url || '')).hostname.toLowerCase(); } catch (_) { return ''; }
}
function normName(name) {
  return String(name || '').toLowerCase().replace(/[\s\-_·•\(\)（）\[\]【】|｜,，.。!！?？:：'"`~]+/g, '');
}
function ruleSignature(source) {
  const s = source || {};
  const rs = s.ruleSearch || {};
  return JSON.stringify([
    String(s.searchUrl || '').trim(),
    String(rs.bookList || '').trim(), String(rs.name || '').trim(), String(rs.bookUrl || '').trim(),
    String((s.ruleToc || {}).chapterList || '').trim(),
    String((s.ruleContent || {}).content || '').trim(),
  ]);
}
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}
function similarity(a, b) {
  if (!a || !b) return 0;
  const max = Math.max(a.length, b.length);
  return max ? 1 - levenshtein(a, b) / max : 1;
}
function quality(item) {
  return (item.successful ? 10000 : 0)
    + Object.keys(item.source || {}).length
    + (item.last_validated_at ? 50 : 0)
    - Math.min(100, item.id || 0) / 1000;
}

function detectDuplicates(items, { threshold = 0.86 } = {}) {
  const list = (items || []).filter((x) => x && x.source);
  const parent = new Map(list.map((x) => [x.id, x.id]));
  const find = (id) => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r);
    let c = id;
    while (parent.get(c) !== c) { const n = parent.get(c); parent.set(c, r); c = n; }
    return r;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const pairReasons = new Map();
  const addPair = (a, b, reason, preserved = false) => {
    if (a.id === b.id) return;
    union(a.id, b.id);
    const key = [Math.min(a.id, b.id), Math.max(a.id, b.id)].join(':');
    const prev = pairReasons.get(key) || { reasons: new Set(), preserved: false };
    prev.reasons.add(reason);
    prev.preserved = prev.preserved || preserved;
    pairReasons.set(key, prev);
  };

  // 1) 同根 URL（含 #/## 后缀碰撞）
  const byRoot = new Map();
  for (const item of list) {
    const k = normalizeRoot(item.url);
    if (!k) continue;
    if (!byRoot.has(k)) byRoot.set(k, []);
    byRoot.get(k).push(item);
  }
  for (const bucket of byRoot.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const collision = bucket[i].identity_key !== bucket[j].identity_key
          && String(bucket[i].url).split('#')[0] === String(bucket[j].url).split('#')[0];
        addPair(bucket[i], bucket[j], 'exact_root', collision);
      }
    }
  }

  // 2) 规则签名一致 + 同域或同名
  const byRule = new Map();
  for (const item of list) {
    const sig = ruleSignature(item.source);
    if (sig === '["","","","","",""]') continue;
    if (!byRule.has(sig)) byRule.set(sig, []);
    byRule.get(sig).push(item);
  }
  for (const bucket of byRule.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        if (hostOf(bucket[i].url) === hostOf(bucket[j].url) || normName(bucket[i].name) === normName(bucket[j].name)) {
          addPair(bucket[i], bucket[j], 'same_rules');
        }
      }
    }
  }

  // 3) 同域 + URL 高相似 / 4) 同类型 + 名称高相似且同域
  const byHost = new Map();
  for (const item of list) {
    const h = hostOf(item.url);
    if (!h) continue;
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h).push(item);
  }
  for (const bucket of byHost.values()) {
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i], b = bucket[j];
        const ua = String(a.url || '').split('#')[0];
        const ub = String(b.url || '').split('#')[0];
        if (ua !== ub && a.type === b.type && similarity(ua, ub) >= threshold) addPair(a, b, 'similar_url');
        const na = normName(a.name), nb = normName(b.name);
        if (na && nb && na !== nb && a.type === b.type && similarity(na, nb) >= threshold) addPair(a, b, 'similar_name');
      }
    }
  }

  const clusters = new Map();
  for (const item of list) {
    const root = find(item.id);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(item);
  }
  const groups = [];
  for (const members of clusters.values()) {
    if (members.length < 2) continue;
    const reasons = new Set();
    let preserved = true;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const p = pairReasons.get([Math.min(members[i].id, members[j].id), Math.max(members[i].id, members[j].id)].join(':'));
        if (p) { p.reasons.forEach((r) => reasons.add(r)); preserved = preserved && p.preserved; }
      }
    }
    if (!reasons.size) continue;
    const sorted = [...members].sort((a, b) => quality(b) - quality(a));
    const confidence = reasons.has('exact_root') || reasons.has('same_rules') ? 'high' : 'medium';
    groups.push({
      reasons: [...reasons],
      confidence,
      preserved_collision: preserved,
      keep_id: sorted[0].id,
      recommended_delete_ids: preserved ? [] : sorted.slice(1).map((x) => x.id),
      all_ids: sorted.map((x) => x.id),
      items: sorted.slice(0, 12).map((x) => ({
        id: x.id, name: x.name, url: x.url, type_label: x.type_label,
        group_name: x.group_name, successful: x.successful, last_validated_at: x.last_validated_at,
      })),
      total_items: sorted.length,
    });
  }
  groups.sort((a, b) => (b.confidence === 'high' ? 1 : 0) - (a.confidence === 'high' ? 1 : 0) || b.total_items - a.total_items);
  const reasonCounts = {};
  for (const g of groups) for (const r of g.reasons) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
  return {
    threshold,
    summary: {
      total_groups: groups.length,
      recommended_delete_count: groups.reduce((s, g) => s + g.recommended_delete_ids.length, 0),
      preserved_collision_groups: groups.filter((g) => g.preserved_collision).length,
      reason_counts: reasonCounts,
    },
    groups,
  };
}

/**
 * 找出与「当前输入 / 正在编辑的书源」相似的已有书源（用于并排对比）。
 * input: { name, url, type, source? }
 * 命中原因：exact_root 同根 URL / same_rules 规则签名一致 / similar_url 同域 URL 高相似 / similar_name 名称高相似 / same_host 同域名
 */
function findSimilar(input, items, { threshold = 0.6, limit = 60 } = {}) {
  const inUrl = String(input?.url || '').trim();
  const inName = String(input?.name || '').trim();
  const inSource = input?.source || null;
  const inSig = inSource ? ruleSignature(inSource) : '';
  const emptySig = '["","","","","",""]';
  const inRoot = normalizeRoot(inUrl);
  const inHost = hostOf(inUrl);
  const na = normName(inName);
  const out = [];
  for (const item of items || []) {
    if (!item) continue;
    const reasons = [];
    let score = 0;
    const itemUrl = String(item.url || '');
    if (inRoot && normalizeRoot(itemUrl) === inRoot) {
      reasons.push('exact_root');
      score = Math.max(score, 100);
    } else if (inHost && hostOf(itemUrl) === inHost) {
      const sim = similarity(itemUrl.split('#')[0], inUrl.split('#')[0]);
      if (sim >= threshold) { reasons.push('similar_url'); score = Math.max(score, 70 + sim * 20); }
      else { reasons.push('same_host'); score = Math.max(score, 50 + sim * 10); }
    }
    if (inSig && inSig !== emptySig && item.source && ruleSignature(item.source) === inSig) {
      reasons.push('same_rules');
      score = Math.max(score, 95);
    }
    const nb = normName(item.name);
    if (na && nb) {
      const sim = similarity(na, nb);
      if (sim >= threshold) {
        reasons.push('similar_name');
        score = Math.max(score, 60 + sim * 20);
        if (input?.type !== undefined && input?.type !== null && Number(item.type) === Number(input.type)) score += 2;
      }
    }
    if (!reasons.length) continue;
    out.push({ item, reasons, score: Math.round(score * 100) / 100 });
  }
  out.sort((a, b) => b.score - a.score || (a.item.id || 0) - (b.item.id || 0));
  return out.slice(0, limit);
}

module.exports = { detectDuplicates, findSimilar, normalizeRoot, ruleSignature, similarity, hostOf, normName };
