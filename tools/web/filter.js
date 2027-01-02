'use strict';
/**
 * 源库筛选与分面计数（服务端唯一真源）。
 *
 * 口径与 Phase 5 前端 library.js 的 matchCol / matchSearch / filtered / distinctOptions /
 * filterCount 严格等价；改为服务端计算后，前端仅需渲染当前页，不再拉取全量 682 条。
 * 本模块只依赖 briefItem 的派生字段，不触碰 ADR-06 旧源。
 */
const DAY_MS = 86400000;

const STATUS_KEYS = [
  'all', 'success', 'baseline', 'confirmed', 'diagnostic', 'fail', 'null',
  'due3', 'due7', 'due30', 'audit', 'ungrouped',
];

function splitTags(name) {
  return String(name || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}

function userTags(item) {
  return splitTags(item.group_name).filter((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
}

function isDue(item, days, nowMs = Date.now()) {
  return item.last_validated_at === null || Date.parse(item.last_validated_at) < nowMs - Number(days) * DAY_MS;
}

function matchCol(item, col, key, nowMs = Date.now()) {
  if (key === 'all') return true;
  const tags = splitTags(item.group_name);
  if (col === 'status') {
    if (key === 'success') return item.successful === true && !item.diagnostic;
    if (key === 'baseline') return item.successful === true;
    if (key === 'confirmed') return item.success_basis === 'local_four_pass';
    if (key === 'diagnostic') return item.successful === true && Boolean(item.diagnostic);
    if (key === 'fail') return item.successful !== true;
    if (key === 'null') return item.last_validated_at === null;
    if (key === 'audit') return tags.some((t) => t.startsWith('审核:'));
    if (key === 'ungrouped') return !tags.some((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
    if (/^due\d+$/.test(key)) return isDue(item, Number(key.slice(3)), nowMs);
    return true;
  }
  if (col === 'group') {
    if (key === '__empty__') return !tags.some((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
    return tags.includes(key);
  }
  if (col === 'auto') return tags.includes(key);
  if (col === 'type') return String(item.type_label || '') === key;
  return true;
}

function matchSearch(item, q) {
  if (!q) return true;
  return [item.name, item.url, item.group_name, item.id, item.error_label]
    .some((v) => String(v ?? '').toLowerCase().includes(q));
}

function normalizeFilters(filters = {}) {
  return {
    status: String(filters.status || 'all'),
    group: String(filters.group || 'all'),
    type: String(filters.type || 'all'),
    auto: String(filters.auto || 'all'),
    search: String(filters.search || '').trim().toLowerCase(),
  };
}

/** 与前端 filtered(ignoreCol) 等价：按除 ignoreCol 外的所有筛选条件过滤。 */
function filterItems(items, filters = {}, { ignoreCol = null, nowMs = Date.now() } = {}) {
  const f = normalizeFilters(filters);
  return items.filter((x) =>
    ['status', 'group', 'type', 'auto'].every((col) => col === ignoreCol || matchCol(x, col, f[col], nowMs))
    && matchSearch(x, f.search));
}

function distinctOptions(items, col, nowMs = Date.now()) {
  const counts = new Map();
  for (const x of items) {
    if (col === 'group') {
      const u = userTags(x);
      for (const t of (u.length ? u : ['__empty__'])) counts.set(t, (counts.get(t) || 0) + 1);
    } else {
      const k = String(x.type_label || '') || '__empty__';
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([key, count]) => ({
      key,
      label: col === 'group'
        ? (key === '__empty__' ? '（空分组）' : key)
        : (key === '__empty__' ? '（未知类型）' : key),
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh'));
}

function optionList(col, items, filters, nowMs) {
  const base = filterItems(items, filters, { ignoreCol: col, nowMs });
  if (col === 'status') {
    return STATUS_KEYS.map((key) => ({
      key,
      label: key,
      count: base.filter((x) => matchCol(x, 'status', key, nowMs)).length,
    }));
  }
  const opts = distinctOptions(base, col, nowMs);
  return [
    { key: 'all', label: '全部', count: base.length },
    ...opts.map((o) => ({ ...o, count: base.filter((x) => matchCol(x, col, o.key, nowMs)).length })),
  ];
}

/** 一次性算出侧栏与各列筛选弹窗所需的全部计数，供前端直接消费。 */
function computeFacets(items, filters, stats = {}, groupStats = {}, { nowMs = Date.now() } = {}) {
  const f = normalizeFilters(filters);
  const list = Array.isArray(items) ? items : [];
  const baseFor = (col) => list.filter((x) =>
    ['status', 'group', 'type', 'auto'].every((c) => c === col || matchCol(x, c, f[c], nowMs))
    && matchSearch(x, f.search));

  // 每列只做一次基础过滤 + 一次单遍计数，避免按每个选项重复 filter（原实现约 30 遍全量扫描）
  const baseStatus = baseFor('status');
  const statusCounts = new Map(STATUS_KEYS.map((k) => [k, 0]));
  const inc = (k) => statusCounts.set(k, statusCounts.get(k) + 1);
  for (const x of baseStatus) {
    const tags = splitTags(x.group_name);
    inc('all');
    if (x.successful === true && !x.diagnostic) inc('success');
    if (x.successful === true) inc('baseline');
    if (x.success_basis === 'local_four_pass') inc('confirmed');
    if (x.successful === true && Boolean(x.diagnostic)) inc('diagnostic');
    if (x.successful !== true) inc('fail');
    if (x.last_validated_at === null) inc('null');
    const parsed = x.last_validated_at === null ? null : Date.parse(x.last_validated_at);
    for (const days of [3, 7, 30]) {
      if (x.last_validated_at === null || parsed < nowMs - days * DAY_MS) inc('due' + days);
    }
    if (tags.some((t) => t.startsWith('审核:'))) inc('audit');
    if (!tags.some((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'))) inc('ungrouped');
  }
  const statusOptions = STATUS_KEYS.map((key) => ({ key, label: key, count: statusCounts.get(key) }));

  const tallyCol = (col, base) => {
    const opts = distinctOptions(base, col, nowMs);
    const counts = new Map();
    for (const x of base) {
      if (col === 'type') {
        const k = String(x.type_label || '') || '__empty__';
        counts.set(k, (counts.get(k) || 0) + 1);
        continue;
      }
      const tags = splitTags(x.group_name);
      if (col === 'group' && !userTags(x).length) {
        counts.set('__empty__', (counts.get('__empty__') || 0) + 1);
        continue;
      }
      const seen = new Set();
      for (const t of tags) {
        if (seen.has(t)) continue;
        seen.add(t);
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [
      { key: 'all', label: '全部', count: base.length },
      ...opts.map((o) => ({ ...o, count: counts.get(o.key) || 0 })),
    ];
  };

  const options = {
    status: statusOptions,
    group: tallyCol('group', baseFor('group')),
    type: tallyCol('type', baseFor('type')),
    auto: tallyCol('auto', baseFor('auto')),
  };
  const total = f.status === 'all'
    ? baseStatus.length
    : baseStatus.filter((x) => matchCol(x, 'status', f.status, nowMs)).length;
  let due3 = 0;
  let audit = 0;
  for (const x of list) {
    if (x.last_validated_at === null || Date.parse(x.last_validated_at) < nowMs - 3 * DAY_MS) due3 += 1;
    if (splitTags(x.group_name).some((t) => t.startsWith('审核:'))) audit += 1;
  }
  const quick = {
    all: stats.total ?? list.length,
    success: (stats.successful ?? 0) - (stats.successful_diagnostic ?? 0),
    confirmed: stats.successful_local ?? 0,
    diagnostic: stats.successful_diagnostic ?? 0,
    due3,
    audit,
    ungrouped: groupStats.ungrouped ?? 0,
  };
  return { filtered_total: total, options, quick };
}

module.exports = {
  STATUS_KEYS, splitTags, userTags, isDue, matchCol, matchSearch,
  normalizeFilters, filterItems, distinctOptions, optionList, computeFacets,
};
