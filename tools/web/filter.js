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
  const total = filterItems(items, filters, { nowMs }).length;
  const options = {
    status: optionList('status', items, filters, nowMs),
    group: optionList('group', items, filters, nowMs),
    type: optionList('type', items, filters, nowMs),
    auto: optionList('auto', items, filters, nowMs),
  };
  const quick = {
    all: stats.total ?? items.length,
    success: (stats.successful ?? 0) - (stats.successful_diagnostic ?? 0),
    confirmed: stats.successful_local ?? 0,
    diagnostic: stats.successful_diagnostic ?? 0,
    due3: items.filter((x) => isDue(x, 3, nowMs)).length,
    audit: items.filter((x) => splitTags(x.group_name).some((t) => t.startsWith('审核:'))).length,
    ungrouped: groupStats.ungrouped ?? 0,
  };
  return { filtered_total: total, options, quick };
}

module.exports = {
  STATUS_KEYS, splitTags, userTags, isDue, matchCol, matchSearch,
  normalizeFilters, filterItems, distinctOptions, optionList, computeFacets,
};
