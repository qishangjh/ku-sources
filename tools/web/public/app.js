'use strict';
const ICONS = {
  filter: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  db: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>',
  shield: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  clock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  empty: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>'
};
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.innerHTML = (kind === 'ok' ? ICONS.check : '') + '<span>' + esc(msg) + '</span>';
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}
function fmt(s) { return s ? String(s).replace('T', ' ').slice(0, 19) : '—'; }
function fmtShort(s) { return s ? String(s).replace('T', ' ').slice(5, 16) : '—'; }
async function api(path, body) {
  const resp = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await resp.json();
  if (!resp.ok || (data.code !== undefined && data.code !== 0)) throw new Error(data.message || ('HTTP ' + resp.status));
  return data;
}

const COLS = [
  { key: 'check', label: '', w: 40, min: 40, fixed: true },
  { key: 'order', label: '顺序', w: 72, min: 72, fixed: true },
  { key: 'id', label: 'ID', w: 56, min: 56 },
  { key: 'name', label: '名称', w: 160, min: 60 },
  { key: 'group_name', label: '分组（可改）', w: 180, min: 70, filter: 'group' },
  { key: 'type_label', label: '源类型', w: 80, min: 60, filter: 'type' },
  { key: 'error_label', label: '失败类型', w: 140, min: 60 },
  { key: 'url', label: '站点地址 / 来源', w: 220, min: 60 },
  { key: 'last_checked_at', label: '最近校验', w: 140, min: 60 },
  { key: 'last_validated_at', label: '成功时间', w: 150, min: 60, filter: 'status' },
  { key: 'action', label: '操作', w: 84, min: 60 }
];
const WIDTH_KEY = 'ku-sources.lib.colWidths.v3';
let widths = {};
try { widths = JSON.parse(localStorage.getItem(WIDTH_KEY) || '{}'); } catch (_) { widths = {}; }
COLS.forEach((c) => { if (typeof widths[c.key] !== 'number' || widths[c.key] < c.min) widths[c.key] = c.w; });

let items = [];
let stats = { total: 0, successful: 0, due_not_successful_within_days: 0, days: 3, last_checked_at: null };
let groupStats = { groups: [], auto_tags: [], ungrouped: 0 };
let days = 3;
let sortMode = 'manual';
let filters = { status: 'all', group: 'all', type: 'all', auto: 'all', search: '' };
let popoverCol = null;
const selected = new Set();
let currentDetailId = null;
let detailTab = 'overview';
let detailItem = null;
let validating = false;
let extractNotes = [];
let step3 = { source: null, result: null, logMd: '', prompt: '' };
let editingId = null; // 当前在 step2 编辑的源库书源 id（null 表示新草稿）
let similarState = { current: null, items: [], excludeId: 0 };
let dedupeState = { groups: [] };
let dragId = null;

async function refreshLib() {
  const data = await api('/api/library?days=' + activeDays() + '&sort=' + encodeURIComponent(sortMode));
  items = data.items || [];
  stats = data.stats || stats;
  if (data.groups) groupStats = data.groups;
  const valid = new Set(items.map((x) => x.id));
  [...selected].forEach((id) => { if (!valid.has(id)) selected.delete(id); });
  renderAll();
}

function dueCutoff(d) { return Date.now() - d * 86400000; }
function isDue(item, d) { return item.last_validated_at === null || Date.parse(item.last_validated_at) < dueCutoff(d); }
const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'success', label: '已成功' },
  { key: 'fail', label: '未成功（含未校验）' },
  { key: 'null', label: '未校验成功（成功时间为空）' },
  { key: 'due3', label: '3 天前未成功' },
  { key: 'due7', label: '7 天前未成功' },
  { key: 'due30', label: '30 天前未成功' },
  { key: 'audit', label: '审核中（含审核标签）' },
  { key: 'ungrouped', label: '未分组' }
];
function splitTags(s) { return String(s || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean); }
function matchCol(item, col, key) {
  if (key === 'all') return true;
  const tags = splitTags(item.group_name);
  if (col === 'status') {
    if (key === 'success') return item.successful === true;
    if (key === 'fail') return item.successful !== true;
    if (key === 'null') return item.last_validated_at === null;
    if (key === 'audit') return tags.some((t) => t.startsWith('审核:'));
    if (key === 'ungrouped') return !tags.some((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
    return isDue(item, Number(key.slice(3)));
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
  return [item.name, item.url, item.group_name, item.id, item.error_label].some((v) => String(v ?? '').toLowerCase().includes(q));
}
function filtered(ignoreCol = null) {
  const q = String(filters.search || '').trim().toLowerCase();
  return items.filter((x) => ['status', 'group', 'type', 'auto'].every((col) => col === ignoreCol || matchCol(x, col, filters[col])) && matchSearch(x, q));
}
function distinctOptions(col) {
  const counts = new Map();
  for (const x of filtered(col)) {
    if (col === 'group') {
      const u = splitTags(x.group_name).filter((t) => !t.startsWith('未通过:') && !t.startsWith('审核:'));
      for (const t of (u.length ? u : ['__empty__'])) counts.set(t, (counts.get(t) || 0) + 1);
    } else {
      const k = String(x.type_label || '') || '__empty__';
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return [...counts.entries()].map(([key, count]) => ({
    key,
    label: col === 'group' ? (key === '__empty__' ? '（空分组）' : key) : (key === '__empty__' ? '（未知类型）' : key),
    count,
  })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
function filterCount(col, key) {
  return filtered(col).filter((x) => matchCol(x, col, key)).length;
}
function activeDays() { return filters.status.startsWith('due') ? Number(filters.status.slice(3)) : days; }
function filterLabel(col) {
  const key = filters[col];
  if (key === 'all') return '';
  if (col === 'status') return (FILTERS.find((f) => f.key === key)?.label || key).replace('（成功时间为空）', '');
  if (col === 'group') return '分组：' + (key === '__empty__' ? '（空分组）' : key);
  if (col === 'auto') return '标签：' + key;
  if (col === 'type') return '类型：' + key;
  return key;
}
function hasActiveFilter() { return ['status', 'group', 'type', 'auto'].some((c) => filters[c] !== 'all') || Boolean(filters.search); }

function renderHead() {
  $('lib-cols').innerHTML = COLS.map((c) => '<col style="width:' + widths[c.key] + 'px">').join('');
  $('lib-table').style.width = Math.max(1300, COLS.reduce((s, c) => s + widths[c.key], 0)) + 'px';
  const all = filtered();
  const allSel = all.length > 0 && all.every((x) => selected.has(x.id));
  $('lib-thead').innerHTML = COLS.map((c) => {
    let inner;
    if (c.key === 'check') inner = '<div class="th-inner align-center"><input type="checkbox" id="check-all" ' + (allSel ? 'checked' : '') + ' title="全选/取消当前筛选结果"></div>';
    else if (c.key === 'order') inner = '<div class="th-inner align-center"><span class="th-label">顺序</span></div>';
    else if (c.filter) {
      const active = filters[c.filter] !== 'all';
      inner = '<div class="th-inner"><span class="th-label">' + esc(c.label.replace('（可改）', '')) + '</span><button class="filter-btn ' + (active ? 'active' : '') + '" data-filter-col="' + c.filter + '" title="按' + esc(c.label) + '筛选">' + ICONS.filter + '</button></div>'
        + (active ? '<span class="th-badge">' + esc(filterLabel(c.filter)) + '</span>' : '');
    } else inner = '<div class="th-inner"><span class="th-label">' + esc(c.label) + '</span></div>';
    return '<th style="width:' + widths[c.key] + 'px">' + inner + (c.fixed ? '' : '<span class="col-resizer" data-col="' + c.key + '" title="拖动调整列宽"></span>') + '</th>';
  }).join('');
  const ca = $('check-all');
  ca.indeterminate = !allSel && all.some((x) => selected.has(x.id));
  ca.addEventListener('change', (e) => {
    all.forEach((x) => { if (e.target.checked) selected.add(x.id); else selected.delete(x.id); });
    renderAll();
  });
  document.querySelectorAll('[data-filter-col]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); openFilterPopover(btn, btn.dataset.filterCol); }));
  document.querySelectorAll('.col-resizer').forEach(bindResize);
}

async function saveOrder(orderedIds) {
  if (sortMode !== 'manual') {
    sortMode = 'manual';
    $('lib-sort').value = 'manual';
  }
  try {
    await api('/api/library/reorder', { ordered_ids: orderedIds });
    await refreshLib();
    toast('✓ 已保存书源顺序，导出顺序同步更新', 'ok');
  } catch (e) { toast('保存顺序失败：' + e.message, 'err'); }
}
function bindOrderEvents(rows) {
  const ids = rows.map((r) => r.id);
  const trs = [...document.querySelectorAll('#lib-tbody tr[data-id]')];
  trs.forEach((tr) => {
    const id = Number(tr.dataset.id);
    const pos = ids.indexOf(id);
    const handle = tr.querySelector('.drag-handle');
    if (handle) handle.addEventListener('mousedown', () => { tr.draggable = true; });
    tr.addEventListener('dragstart', (e) => {
      if (!tr.draggable) { e.preventDefault(); return; }
      dragId = id;
      tr.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', String(id)); } catch (_) {}
    });
    tr.addEventListener('dragover', (e) => {
      if (dragId === null || dragId === id) return;
      e.preventDefault();
      tr.classList.add('drag-over');
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('drag-over'));
    tr.addEventListener('drop', (e) => {
      e.preventDefault();
      tr.classList.remove('drag-over');
      if (dragId === null || dragId === id) return;
      const next = ids.filter((x) => x !== dragId);
      const at = next.indexOf(id);
      next.splice(pos < ids.indexOf(id) ? at + 1 : at, 0, dragId);
      dragId = null;
      saveOrder(next);
    });
    tr.addEventListener('dragend', () => {
      dragId = null;
      tr.draggable = false;
      tr.classList.remove('dragging');
      document.querySelectorAll('#lib-tbody tr.drag-over').forEach((x) => x.classList.remove('drag-over'));
    });
    tr.querySelectorAll('.order-btn').forEach((btn) => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = Number(btn.dataset.dir);
      const to = pos + dir;
      if (to < 0 || to >= ids.length) return;
      const next = [...ids];
      [next[pos], next[to]] = [next[to], next[pos]];
      saveOrder(next);
    }));
  });
}

function renderBody() {
  const rows = filtered();
  if (!rows.length) {
    $('lib-tbody').innerHTML = '<tr><td colspan="' + COLS.length + '"><div class="empty-state"><div class="empty-ico">' + ICONS.empty + '</div><div style="font-weight:600;color:var(--ink-2)">当前筛选下没有书源</div><div class="hint" style="margin-top:4px">可切换左侧分组 / 快捷视图，或清空筛选查看全部</div><button class="btn sm" style="margin-top:12px" id="empty-clear">清除筛选</button></div></td></tr>';
    $('empty-clear').addEventListener('click', () => clearFilters());
    return;
  }
  $('lib-tbody').innerHTML = rows.map((r, i) => {
    const errCls = r.successful ? '' : (r.disposition === 'QUARANTINE' ? 'danger' : r.disposition === 'REVIEW' ? 'warn' : '');
    const errText = r.successful ? '—' : esc(r.error_label || '—');
    return '<tr class="' + (selected.has(r.id) ? 'selected' : '') + '" data-id="' + r.id + '">' +
      '<td style="text-align:center"><input type="checkbox" class="row-check" value="' + r.id + '" ' + (selected.has(r.id) ? 'checked' : '') + '></td>' +
      '<td><div class="order-cell"><span class="drag-handle" title="按住拖动调整顺序（导出顺序同步）">⋮⋮</span>' +
        '<button class="order-btn" data-dir="-1" title="上移一位"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button class="order-btn" data-dir="1" title="下移一位"' + (i === rows.length - 1 ? ' disabled' : '') + '>↓</button></div></td>' +
      '<td class="id-cell">' + r.id + '</td>' +
      '<td><div class="cell-ellipsis name-cell" title="' + esc(r.name) + '">' + esc(r.name) + '</div></td>' +
      '<td><input class="group-input" data-id="' + r.id + '" list="group-datalist" value="' + esc(r.group_name || '') + '" placeholder="填写分组" title="可输入或从已有分组选择，Enter 保存，不影响成功时间"></td>' +
      '<td><span class="tag">' + esc(r.type_label) + '</span></td>' +
      '<td><span class="tag ' + errCls + '" title="' + esc(r.error_type || '') + '">' + errText + '</span></td>' +
      '<td><div class="url-main" title="' + esc(r.url) + '">' + esc(r.url) + '</div><div class="url-sub">' + esc(r.origin) + (r.template ? ' · ' + esc(r.template) : '') + '</div></td>' +
      '<td class="time-cell ' + (r.last_checked_at ? '' : 'empty') + '" title="' + esc(fmt(r.last_checked_at)) + '">' + fmtShort(r.last_checked_at) + '</td>' +
      '<td>' + (r.last_validated_at
        ? '<span class="success-time" title="' + esc(fmt(r.last_validated_at)) + '">' + ICONS.check + fmtShort(r.last_validated_at) + '</span>'
        : '<span class="time-cell empty" title="最后成功校验时间为空">— 未成功</span>') + '</td>' +
      '<td><button class="link-btn edit-btn" data-id="' + r.id + '">编辑</button><button class="link-btn detail-btn" data-id="' + r.id + '">详情</button></td>' +
    '</tr>';
  }).join('');
  document.querySelectorAll('.row-check').forEach((box) => box.addEventListener('change', () => {
    const id = Number(box.value);
    if (box.checked) selected.add(id); else selected.delete(id);
    renderAll();
  }));
  document.querySelectorAll('.group-input').forEach((inp) => {
    inp.addEventListener('change', () => saveGroup(inp));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') inp.blur();
      if (e.key === 'Escape') { inp.value = items.find((x) => x.id === Number(inp.dataset.id)).group_name || ''; inp.blur(); }
    });
  });
  document.querySelectorAll('.detail-btn').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); openDetail(Number(btn.dataset.id)); }));
  document.querySelectorAll('.edit-btn').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); openEditor(Number(btn.dataset.id)); }));
  // 点击整行（非勾选框 / 分组输入 / 按钮）即可跳转到编辑书源界面
  document.querySelectorAll('#lib-tbody tr[data-id]').forEach((tr) => tr.addEventListener('click', (e) => {
    if (e.target.closest('input,button,a,select,textarea,label,.drag-handle')) return;
    openEditor(Number(tr.dataset.id));
  }));
  bindOrderEvents(rows);
}
async function saveGroup(inp) {
  const id = Number(inp.dataset.id);
  try {
    const data = await api('/api/library/group', { id, group: inp.value.trim() });
    const idx = items.findIndex((x) => x.id === id);
    if (idx >= 0) items[idx] = { ...items[idx], ...data.item };
    if (data.groups) groupStats = data.groups;
    inp.value = data.item.group_name || '';
    renderSidebar();
    toast('✓ 已保存 #' + id + ' 分组「' + (data.item.group_name || '空') + '」，成功时间未变动', 'ok');
  } catch (e) {
    const old = items.find((x) => x.id === id);
    inp.value = old ? (old.group_name || '') : '';
    toast('保存分组失败：' + e.message, 'err');
  }
}
function renderSidebar() {
  const groups = groupStats.groups || [];
  const autos = groupStats.auto_tags || [];
  const total = stats.total ?? items.length;
  const ok = stats.successful ?? items.filter((x) => x.successful === true).length;
  const audit = items.filter((x) => splitTags(x.group_name).some((t) => t.startsWith('审核:'))).length;
  const quick = [
    { col: 'status', key: 'all', label: '全部书源', count: total, dot: '' },
    { col: 'status', key: 'success', label: '已校验成功', count: ok, dot: 'ok' },
    { col: 'status', key: 'due3', label: '待重测（3 天）', count: items.filter((x) => isDue(x, 3)).length, dot: 'warn' },
    { col: 'status', key: 'audit', label: '审核中', count: audit, dot: 'info' },
    { col: 'status', key: 'ungrouped', label: '未分组', count: groupStats.ungrouped ?? 0, dot: '' },
  ];
  $('sidebar-quick').innerHTML = quick.map((q) =>
    '<button class="side-filter ' + (filters[q.col] === q.key && filters.group === 'all' && filters.auto === 'all' ? 'active' : '') + '" data-col="' + q.col + '" data-key="' + esc(q.key) + '"><span class="sf-dot ' + q.dot + '"></span><span class="sf-name">' + esc(q.label) + '</span><span class="sf-count num">' + q.count + '</span></button>'
  ).join('');
  $('sidebar-group-count').textContent = groups.length ? '(' + groups.length + ')' : '';
  $('sidebar-groups').innerHTML = groups.map((g) =>
    '<button class="side-filter sub ' + (filters.group === g.name ? 'active' : '') + '" data-col="group" data-key="' + esc(g.name) + '" title="按分组「' + esc(g.name) + '」筛选"><span class="sf-dot"></span><span class="sf-name">' + esc(g.name) + '</span><span class="sf-count num">' + g.count + '</span></button>'
  ).join('') || '<div class="hint" style="padding:4px 12px">暂无分组，点「管理分组」新建</div>';
  $('sidebar-auto').innerHTML = autos.map((g) =>
    '<button class="side-filter sub tiny ' + (filters.auto === g.name ? 'active' : '') + '" data-col="auto" data-key="' + esc(g.name) + '" title="' + esc(g.name) + '"><span class="sf-dot ' + (g.kind === 'fail' ? 'warn' : 'info') + '"></span><span class="sf-name">' + esc(g.name) + '</span><span class="sf-count num">' + g.count + '</span></button>'
  ).join('') || '<div class="hint" style="padding:4px 12px">暂无自动标签</div>';
  const dl = groups.map((g) => '<option value="' + esc(g.name) + '"></option>').join('');
  const d1 = $('group-datalist'), d2 = $('gm-datalist');
  if (d1) d1.innerHTML = dl;
  if (d2) d2.innerHTML = dl;
  document.querySelectorAll('#sidebar-nav .side-filter').forEach((btn) => btn.addEventListener('click', () => {
    const col = btn.dataset.col, key = btn.dataset.key;
    filters = { status: 'all', group: 'all', type: 'all', auto: 'all', search: filters.search };
    filters[col] = key;
    renderAll();
    closePopover();
    if (col !== 'status' || key.startsWith('due')) refreshLib().catch((e) => toast('刷新统计失败：' + e.message, 'err'));
  }));
}
function renderStats() {
  const total = stats.total ?? items.length;
  const ok = stats.successful ?? items.filter((x) => x.successful === true).length;
  const d = activeDays();
  const due = d === 3 ? (stats.due_not_successful_within_days ?? items.filter((x) => isDue(x, d)).length)
    : items.filter((x) => isDue(x, d)).length;
  const last = stats.last_checked_at || items.reduce((m, x) => (x.last_checked_at && x.last_checked_at > m ? x.last_checked_at : m), '');
  $('st-total').textContent = total;
  $('st-success').textContent = ok;
  $('st-due-label').textContent = d + ' 天前未成功';
  $('st-due').textContent = due;
  $('st-due-foot').textContent = '对应统计 days=' + d;
  $('st-last').textContent = fmt(last).slice(0, 16);
  $('top-last-check').textContent = '最近校验 ' + fmt(last).slice(0, 16);
  $('nav-lib-count').textContent = total;
  $('days-tag').textContent = d + ' 天';
  document.querySelectorAll('.stat.clickable').forEach((b) => b.classList.toggle('active', filters.status === b.dataset.stat));
}
function renderCounts() {
  const f = filtered().length;
  $('cnt-sel').textContent = selected.size;
  $('cnt-filtered').textContent = f;
  $('cnt-total').textContent = stats.total ?? items.length;
  $('vsel-n').textContent = '(' + selected.size + ')';
  $('esel-n').textContent = '(' + selected.size + ')';
  $('dsel-n').textContent = '(' + selected.size + ')';
  $('gsel-n').textContent = '(' + selected.size + ')';
  const noSel = selected.size === 0;
  ['btn-validate-selected','btn-export-selected','btn-delete-selected','btn-batch-group'].forEach((id) => {
    $(id).disabled = noSel || validating;
    $(id).title = noSel ? '请先勾选书源' : '';
  });
  ['btn-validate-all','btn-validate-due','btn-export-success','btn-select-all','btn-clear-sel','btn-reset-width','btn-import','btn-refresh','btn-dedupe','btn-group-manage','btn-group-manage-bar','lib-sort'].forEach((id) => { if ($(id)) $(id).disabled = validating; });
  $('btn-stop-validate').disabled = !validating;
  const chip = $('filter-chip');
  chip.classList.toggle('hidden', !hasActiveFilter());
  const parts = ['status', 'group', 'type', 'auto'].map(filterLabel).filter(Boolean);
  if (filters.search) parts.push('搜索：' + filters.search);
  $('filter-chip-text').textContent = '筛选：' + (parts.join(' · ') || '全部');
  $('order-hint').textContent = sortMode === 'manual'
    ? '手动顺序：拖动行首 ⋮⋮ 或点 ↑↓ 调整顺序，导出的书源顺序与此处一致'
    : '当前按「' + ($('lib-sort').selectedOptions[0]?.textContent || sortMode) + '」查看；切回「手动顺序」后可拖拽或用 ↑↓ 调整';
}
function renderAll() { renderHead(); renderBody(); renderSidebar(); renderStats(); renderCounts(); }
async function setFilter(col, key) {
  filters[col] = key;
  if (col === 'status' && key.startsWith('due')) days = Number(key.slice(3));
  renderAll();
  closePopover();
  try { await refreshLib(); } catch (e) { toast('刷新统计失败：' + e.message, 'err'); }
}
async function clearFilters() {
  filters = { status: 'all', group: 'all', type: 'all', auto: 'all', search: '' };
  $('top-search').value = '';
  $('top-search-clear').classList.add('hidden');
  renderAll(); closePopover();
  try { await refreshLib(); } catch (e) { toast('刷新统计失败：' + e.message, 'err'); }
}
function openFilterPopover(anchor, col) {
  const pop = $('filter-pop');
  popoverCol = col;
  const opts = col === 'status' ? FILTERS.map((f) => ({ key: f.key, label: f.label, count: filterCount('status', f.key) }))
    : [{ key: 'all', label: '全部', count: filtered(col).length },
      ...distinctOptions(col).map((o) => ({ ...o, count: filterCount(col, o.key) }))];
  const searchable = col === 'group';
  const renderOpts = (list) => '<button class="pop-opt ' + (list.key === filters[col] ? ' active' : '') + '" data-key="' + esc(list.key) + '"><span class="pop-radio"></span><span>' + esc(list.label) + '</span><span class="pop-count num">' + list.count + '</span></button>';
  $('filter-options').innerHTML = (searchable ? '<input type="text" id="pop-search" placeholder="搜索分组…" style="width:100%;margin-bottom:8px">' : '')
    + '<div id="pop-list">' + opts.map(renderOpts).join('') + '</div>';
  const bind = () => pop.querySelectorAll('.pop-opt').forEach((b) => b.addEventListener('click', () => setFilter(col, b.dataset.key)));
  bind();
  if (searchable) {
    $('pop-search').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      const shown = opts.filter((o) => !q || o.label.toLowerCase().includes(q));
      $('pop-list').innerHTML = shown.map(renderOpts).join('') || '<div class="hint" style="padding:8px">无匹配分组</div>';
      bind();
    });
  }
  pop.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.min(window.innerWidth - 300, Math.max(10, r.right - 288)) + 'px';
  pop.style.top = Math.min(window.innerHeight - 360, r.bottom + 8) + 'px';
}
function closePopover() { $('filter-pop').classList.add('hidden'); popoverCol = null; }
document.addEventListener('click', (e) => {
  if (!$('filter-pop').contains(e.target) && !e.target.closest('[data-filter-col]')) closePopover();
});
$('table-scroll').addEventListener('scroll', closePopover);
$('chip-clear').addEventListener('click', clearFilters);
document.querySelectorAll('.stat.clickable').forEach((b) => b.addEventListener('click', () => setFilter('status', b.dataset.stat)));
let searchTimer = null;
$('top-search').addEventListener('input', (e) => {
  const q = e.target.value;
  $('top-search-clear').classList.toggle('hidden', !q);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { filters.search = q; renderAll(); }, 180);
});
$('top-search-clear').addEventListener('click', () => {
  $('top-search').value = ''; $('top-search-clear').classList.add('hidden');
  filters.search = ''; renderAll();
});
$('lib-sort').addEventListener('change', (e) => {
  sortMode = e.target.value;
  refreshLib().catch((err) => toast('切换排序失败：' + err.message, 'err'));
});

function bindResize(el) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const key = el.dataset.col;
    const col = COLS.find((c) => c.key === key);
    const startX = e.clientX, startW = widths[key];
    el.classList.add('dragging');
    const onMove = (ev) => {
      widths[key] = Math.max(col.min, startW + ev.clientX - startX);
      $('lib-cols').querySelectorAll('col')[COLS.indexOf(col)].style.width = widths[key] + 'px';
      $('lib-table').style.width = Math.max(1200, COLS.reduce((s, c) => s + widths[c.key], 0)) + 'px';
    };
    const onUp = () => {
      el.classList.remove('dragging');
      try { localStorage.setItem(WIDTH_KEY, JSON.stringify(widths)); } catch (_) {}
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      toast('列宽已保存', 'ok');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}
$('btn-reset-width').addEventListener('click', () => {
  COLS.forEach((c) => { widths[c.key] = c.w; });
  try { localStorage.removeItem(WIDTH_KEY); } catch (_) {}
  renderHead();
  toast('已恢复默认列宽', 'ok');
});

$('btn-select-all').addEventListener('click', () => { filtered().forEach((x) => selected.add(x.id)); renderAll(); toast('已全选当前筛选的 ' + filtered().length + ' 条书源'); });
$('btn-clear-sel').addEventListener('click', () => { selected.clear(); renderAll(); });
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function toBookSource(x) {
  return x.source ? x.source : { bookSourceName: x.name, bookSourceUrl: x.url, bookSourceType: x.type, bookSourceGroup: x.group_name };
}
$('btn-export-success').addEventListener('click', async () => {
  try {
    const data = await api('/api/library/export', { scope: 'successful' });
    download('sources-successful.json', JSON.stringify(data.items, null, 2) + '\n');
    toast('✓ 已导出 ' + data.count + ' 条已校验成功书源', 'ok');
  } catch (e) { toast('导出失败：' + e.message, 'err'); }
});
$('btn-export-selected').addEventListener('click', async () => {
  if (!selected.size) return toast('请先勾选要导出的书源', 'err');
  try {
    const data = await api('/api/library/export', { scope: 'selected', ids: [...selected] });
    download('sources-selected.json', JSON.stringify(data.items, null, 2) + '\n');
    toast('✓ 已导出选中的 ' + data.count + ' 条书源', 'ok');
  } catch (e) { toast('导出失败：' + e.message, 'err'); }
});

async function runValidate(scope) {
  if (validating) return;
  const scopeLabel = scope === 'selected' ? '校验选中' : scope === 'due' ? '校验窗口内未成功' : '校验全部';
  const total = scope === 'all' ? (stats.total ?? items.length)
    : scope === 'due' ? (stats.due_not_successful_within_days ?? items.filter((x) => isDue(x, activeDays())).length)
      : selected.size;
  if (!total) return toast('当前范围没有需要校验的书源');
  validating = true;
  renderCounts();
  $('progress-banner').classList.remove('hidden');
  $('progress-label').textContent = scopeLabel + '…（' + ($('lib-workers').value || 4) + ' 路并发，同根域仍 1s 限频）';
  $('progress-meta').textContent = '已用时 0.0s · 正在准备…';
  $('progress-fill').style.width = '2%';
  $('progress-num').textContent = '0 / ' + total;
  const started = Date.now();
  const elapsed = () => ((Date.now() - started) / 1000).toFixed(1) + 's';
  let mergedCount = -1;
  // 实时进度 + 行内实时更新：轮询服务端批量校验进度（POST /api/library/validate 要等整批结束才返回）
  const poll = setInterval(async () => {
    try {
      const st = await api('/api/library/validate/status');
      const p = st && st.progress;
      if (!p || !p.total) { $('progress-meta').textContent = '已用时 ' + elapsed() + ' · 正在校验…'; return; }
      const done = Math.min(p.completed || 0, p.total);
      const pct = Math.max(2, Math.round((done / p.total) * 100));
      $('progress-fill').style.width = pct + '%';
      $('progress-num').textContent = done + ' / ' + p.total;
      const active = Array.isArray(p.active) && p.active.length ? ' · 进行中：' + p.active.slice(0, 3).join('、') : '';
      const last = p.last_item ? ' · 最近：' + (p.last_item.ok ? '✓ ' : '✗ ') + p.last_item.name
        + (p.last_item.ok ? '' : '（' + (p.last_item.error_label || p.last_item.error || '未通过') + '）') : '';
      $('progress-meta').textContent = '已用时 ' + elapsed() + ' · 已完成 ' + done + ' / ' + p.total
        + '（成功 ' + (p.successful || 0) + '，未通过 ' + (p.failed || 0) + '）' + active + last;
      // 把刚校验完的行（分组里的「未通过:<失败类型>」、失败类型、成功时间等）实时合并进表格
      if (Array.isArray(p.recent) && p.recent.length && p.completed !== mergedCount) {
        mergedCount = p.completed;
        let touched = false;
        for (const fresh of p.recent) {
          const idx = items.findIndex((x) => x.id === fresh.id);
          if (idx >= 0) { items[idx] = { ...items[idx], ...fresh }; touched = true; }
        }
        if (touched) renderAll();
      }
    } catch (_) {
      $('progress-meta').textContent = '已用时 ' + elapsed() + ' · 正在校验…';
    }
  }, 700);
  try {
    const data = await api('/api/library/validate', { scope, ids: [...selected], days: activeDays(), workers: Number($('lib-workers').value) || 4, scriptProbe: $('lib-script-probe')?.checked === true });
    $('progress-fill').style.width = '100%';
    $('progress-num').textContent = data.total + ' / ' + data.total;
    await refreshLib();
    toast((data.stopped ? '⏹ 已停止：完成 ' + data.completed + ' / ' + data.total + ' 条' : '✓ 校验 ' + data.total + ' 条')
      + '，成功 ' + data.successful + ' 条；成功时间已自动记录', data.stopped ? '' : 'ok');
  } catch (e) {
    toast('校验失败：' + e.message, 'err');
  } finally {
    clearInterval(poll);
    validating = false;
    $('progress-banner').classList.add('hidden');
    renderCounts();
  }
}
$('btn-validate-all').addEventListener('click', () => runValidate('all'));
$('btn-validate-due').addEventListener('click', () => runValidate('due'));
$('btn-validate-selected').addEventListener('click', () => { if (!selected.size) return toast('请先勾选要校验的书源', 'err'); runValidate('selected'); });
$('btn-stop-validate').addEventListener('click', async () => {
  try {
    const data = await api('/api/library/validate/stop', {});
    toast(data.stopped ? '已请求停止：正在中断在途请求，已完成结果会保留' : (data.message || '当前没有进行中的校验'), 'ok');
  } catch (e) { toast('停止失败：' + e.message, 'err'); }
});
$('btn-refresh').addEventListener('click', async () => { try { await refreshLib(); toast('已刷新源库统计与表格', 'ok'); } catch (e) { toast('刷新失败：' + e.message, 'err'); } });

function closeModals() {
  $('drawer-mask').classList.remove('open'); $('detail-drawer').classList.remove('open');
  $('import-modal').classList.remove('open'); $('delete-modal').classList.remove('open');
  $('dedupe-modal').classList.remove('open'); $('group-modal').classList.remove('open');
}

// 查重 / 相似书源
const REASON_ZH = { exact_root: '同根 URL', same_rules: '规则签名一致', similar_url: 'URL 高相似', similar_name: '名称高相似' };
async function runDedupe() {
  $('dedupe-run').disabled = true;
  $('dedupe-summary').textContent = '检测中…';
  try {
    const data = await api('/api/library/dedupe', {
      threshold: Number($('dedupe-threshold').value) || 0.86,
      include_preserved: $('dedupe-preserved').checked,
    });
    const groups = data.groups || [];
    dedupeState = { groups, mergeGroups: [] };
    $('dedupe-apply-text').value = '';
    $('dedupe-summary').textContent = '共 ' + data.summary.total_groups + ' 组，建议删除 ' + data.summary.recommended_delete_count + ' 条'
      + (data.summary.preserved_collision_hidden ? '（另隐藏 ' + data.summary.preserved_collision_hidden + ' 组同根键碰撞）' : '');
    $('dedupe-list').innerHTML = groups.length ? groups.map((g, gi) => {
      const tags = g.reasons.map((r) => '<span class="tag ' + (g.confidence === 'high' ? 'warn' : 'info') + '">' + esc(REASON_ZH[r] || r) + '</span>').join(' ');
      const rows = g.items.map((x) => {
        const isKeep = x.id === g.keep_id;
        const checked = !isKeep && g.recommended_delete_ids.includes(x.id) ? 'checked' : '';
        return '<div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--line)">'
          + '<input type="checkbox" class="dedupe-check" value="' + x.id + '" ' + checked + ' ' + (isKeep ? 'disabled' : '') + '>'
          + '<span class="tag ' + (isKeep ? 'ok' : '') + '">' + (isKeep ? '保留' : '#' + x.id) + '</span>'
          + '<span style="flex:1;min-width:0;overflow:hidden"><span style="font-weight:600">' + esc(x.name) + '</span> <span class="hint mono">' + esc(x.url) + '</span></span>'
          + '<span class="hint" style="white-space:nowrap">' + esc(x.type_label) + ' · ' + esc(x.successful ? '已成功' : (x.group_name || '未分组')) + '</span>'
          + '<button type="button" class="btn sm ghost dedupe-edit" data-id="' + x.id + '" title="跳转到书源编辑界面">编辑</button></div>';
      }).join('');
      return '<div class="card" style="margin-bottom:10px;padding:12px 14px">'
        + '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px"><strong>组 ' + (gi + 1) + '</strong>' + tags
        + (g.preserved_collision ? '<span class="tag">同根键碰撞（设计保留）</span>' : '')
        + '<span class="hint">共 ' + g.total_items + ' 条</span>'
        + '<button type="button" class="btn sm" style="margin-left:auto" data-merge-group="' + gi + '">合并本组 → Agent prompt</button></div>' + rows + '</div>';
    }).join('') : '<div class="empty-state"><div style="font-weight:600">未发现重复或相似书源</div><div class="hint" style="margin-top:4px">可调低相似度阈值或勾选「包含同根键碰撞」</div></div>';
    document.querySelectorAll('.dedupe-edit').forEach((b) => b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      openEditor(Number(b.dataset.id));
    }));
    document.querySelectorAll('[data-merge-group]').forEach((b) => b.addEventListener('click', () => {
      const g = dedupeState.groups[Number(b.dataset.mergeGroup)];
      if (g) generateMergePrompt([g]);
    }));
    updateDedupeCount();
  } catch (e) { toast('查重失败：' + e.message, 'err'); }
  finally { $('dedupe-run').disabled = false; }
}
// 把重复书源组发给 Agent：生成合并 prompt（含全部书源 JSON，已脱敏）
async function generateMergePrompt(groups) {
  const payload = (groups || []).map((g) => ({
    ids: Array.isArray(g.all_ids) && g.all_ids.length ? g.all_ids : (g.items || []).map((x) => x.id),
    reasons: g.reasons || [],
  })).filter((g) => g.ids.length);
  if (!payload.length) return toast('没有可合并的重复书源组', 'err');
  try {
    const data = await api('/api/library/merge-prompt', { groups: payload });
    dedupeState.mergeGroups = groups;
    $('dedupe-merge-text').value = data.prompt;
    $('dedupe-apply-text').value = '';
    $('dedupe-apply-hint').textContent = '';
    $('dedupe-merge-panel').classList.remove('hidden');
    toast('✓ 已生成合并 prompt：' + data.group_count + ' 组 / ' + data.source_count + ' 条书源', 'ok');
  } catch (e) { toast('生成合并 prompt 失败：' + e.message, 'err'); }
}
function updateDedupeCount() {
  const n = document.querySelectorAll('.dedupe-check:checked').length;
  $('dedupe-del-n').textContent = '(' + n + ')';
  $('dedupe-delete').disabled = n === 0;
}
$('btn-dedupe').addEventListener('click', () => { $('drawer-mask').classList.add('open'); $('dedupe-modal').classList.add('open'); runDedupe(); });
$('dedupe-close').addEventListener('click', closeModals);
$('dedupe-cancel').addEventListener('click', closeModals);
$('dedupe-run').addEventListener('click', runDedupe);
$('dedupe-preserved').addEventListener('change', runDedupe);
$('dedupe-threshold').addEventListener('change', runDedupe);
$('dedupe-list').addEventListener('change', updateDedupeCount);
$('dedupe-merge-all').addEventListener('click', () => {
  const groups = (dedupeState.groups || []).filter((g) => (g.items || []).length > 1);
  if (!groups.length) return toast('当前没有可合并的重复书源组', 'err');
  generateMergePrompt(groups);
});
$('dedupe-merge-copy').addEventListener('click', () => copyText($('dedupe-merge-text').value, '已复制合并 prompt，可直接粘贴给 Agent'));
$('dedupe-merge-download').addEventListener('click', () => { download('merge-prompt.md', $('dedupe-merge-text').value); toast('已下载 merge-prompt.md', 'ok'); });
$('dedupe-merge-close').addEventListener('click', () => $('dedupe-merge-panel').classList.add('hidden'));
// 合并工作流收口：把 Agent 返回的 JSON 数组按组替换旧书源，并自动校验
function parseMergeJson(text) {
  const parsed = JSON.parse(text);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  if (!arr.length || arr.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) {
    throw new Error('合并结果必须是书源 JSON 对象，或由书源对象组成的数组');
  }
  return arr;
}
function applyResultSummary(lib) {
  return lib.successful ? '校验通过（valid / ENABLE）' : '校验未通过：' + (lib.error_label || lib.verdict || '未知原因') + '（原因已计入分组）';
}
$('dedupe-apply').addEventListener('click', async () => {
  const text = $('dedupe-apply-text').value.trim();
  if (!text) return toast('请先粘贴 Agent 返回的合并书源 JSON', 'err');
  const groups = dedupeState.mergeGroups || [];
  if (!groups.length) return toast('请先点「生成合并 prompt 给 Agent」，再粘贴合并结果', 'err');
  let sources;
  try { sources = parseMergeJson(text); } catch (e) { return toast('JSON 解析失败：' + e.message, 'err'); }
  if (sources.length !== groups.length) {
    return toast('返回 ' + sources.length + ' 条书源，与请求合并的 ' + groups.length + ' 组不匹配（第 N 项对应第 N 组）', 'err');
  }
  const payload = groups.map((g, i) => ({
    ids: Array.isArray(g.all_ids) && g.all_ids.length ? g.all_ids : (g.items || []).map((x) => x.id),
    source: sources[i],
  }));
  const total = payload.reduce((s, g) => s + g.ids.length, 0);
  if (!window.confirm('将用 ' + sources.length + ' 条合并结果替换 ' + payload.length + ' 组共 ' + total + ' 条旧书源，并自动校验一次；旧记录会从本机源库删除（不改动 sources/*.json）。继续？')) return;
  const btn = $('dedupe-apply'); const label = btn.textContent;
  btn.disabled = true; btn.textContent = '替换并校验中…'; $('dedupe-apply-hint').textContent = '';
  try {
    const data = await api('/api/library/apply-merge', { groups: payload, validate: true });
    const applied = data.applied || [];
    const libs = applied.map((a) => a.library || a.item);
    const okCount = libs.filter((x) => x.successful).length;
    const replaced = applied.reduce((s, a) => s + (a.replaced_ids || []).length, 0);
    const hint = '已替换 ' + replaced + ' 条 → ' + applied.length + ' 条合并结果；校验通过 ' + okCount + ' 条'
      + (applied.length - okCount ? '，未通过 ' + (applied.length - okCount) + ' 条（原因已计入分组）' : '');
    toast('✓ 已应用 ' + applied.length + ' 组合并结果（替换 ' + replaced + ' 条旧书源）：通过 ' + okCount + '，未通过 ' + (applied.length - okCount), applied.length - okCount ? 'err' : 'ok');
    await refreshLib();
    await runDedupe();
    $('dedupe-apply-hint').textContent = hint;
  } catch (e) { toast('应用合并结果失败：' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = label; }
});
$('dedupe-delete').addEventListener('click', async () => {
  const ids = [...document.querySelectorAll('.dedupe-check:checked')].map((x) => Number(x.value));
  if (!ids.length) return;
  if (!window.confirm('确定从本机源库删除选中的 ' + ids.length + ' 条重复/相似书源？不会改动 sources/*.json')) return;
  try {
    const data = await api('/api/library/delete', { ids });
    closeModals(); await refreshLib();
    toast('✓ 已删除 ' + data.deleted + ' 条重复书源', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
});
$('btn-delete-selected').addEventListener('click', () => {
  if (!selected.size) return toast('请先勾选要删除的书源', 'err');
  $('delete-text').innerHTML = '将从本机源库删除选中的 <strong>' + selected.size + '</strong> 条书源，操作不可撤销；<strong>不会改动 sources/*.json</strong>。';
  $('drawer-mask').classList.add('open'); $('delete-modal').classList.add('open');
});
$('delete-close').addEventListener('click', closeModals);
$('delete-cancel').addEventListener('click', closeModals);
$('delete-confirm').addEventListener('click', async () => {
  const ids = [...selected];
  try {
    const data = await api('/api/library/delete', { ids });
    selected.clear(); closeModals();
    await refreshLib();
    toast('✓ 已删除 ' + data.deleted + ' 条，sources/*.json 未改动', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
});

// 详情抽屉（真实数据来自 GET /api/library/:id）
async function openDetail(id) {
  try {
    const data = await api('/api/library/' + id);
    detailItem = data.item;
    currentDetailId = id; detailTab = 'overview';
    const x = detailItem;
    $('drawer-name').textContent = x.name || '书源详情';
    $('drawer-sub').innerHTML = '<span class="tag">#' + x.id + '</span><span class="tag ' + (x.successful ? 'ok' : x.disposition === 'QUARANTINE' ? 'danger' : x.disposition === 'REVIEW' ? 'warn' : '') + '">' + esc(x.successful ? '已成功 · ENABLE' : (x.disposition || '未校验')) + '</span><span class="tag">' + esc(x.type_label) + '</span>';
    document.querySelectorAll('#drawer-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === 'overview'));
    renderDrawerBody();
    $('drawer-mask').classList.add('open'); $('detail-drawer').classList.add('open');
  } catch (e) { toast('加载详情失败：' + e.message, 'err'); }
}
function copyText(text, msg) {
  navigator.clipboard.writeText(text).then(() => toast(msg, 'ok')).catch(() => toast('复制权限受限，请手动全选复制', 'err'));
}
function renderDrawerBody() {
  const x = detailItem;
  if (!x) return;
  if (detailTab === 'overview') {
    $('drawer-body').innerHTML = '<dl class="kv">' +
      '<dt>站点地址</dt><dd class="mono">' + esc(x.url) + '</dd>' +
      '<dt>identity_key</dt><dd class="mono">' + esc(x.identity_key) + '</dd>' +
      '<dt>分组</dt><dd>' + esc(x.group_name || '—') + '</dd>' +
      '<dt>来源 / 模板</dt><dd>' + esc(x.origin) + (x.template ? ' · ' + esc(x.template) : '') + '</dd>' +
      '<dt>最近校验</dt><dd>' + esc(fmt(x.last_checked_at)) + '</dd>' +
      '<dt>成功时间</dt><dd>' + esc(fmt(x.last_validated_at)) + '</dd>' +
      '<dt>verdict / disposition</dt><dd class="mono">' + esc(x.verdict || '—') + ' / ' + esc(x.disposition || 'null') + '</dd>' +
      '<dt>失败类型</dt><dd>' + esc(x.error_label) + (x.error_type ? ' <span class="tag">' + esc(x.error_type) + '</span>' : '') + '</dd>' +
      '<dt>备注</dt><dd>' + esc(x.notes || '—') + '</dd></dl>' +
      '<div class="callout">' + ICONS.shield + '<span>此面板显示脱敏后的元数据与逐环节证据；原始书源 JSON 内的站点 API 规则保持规范保真，不在此处展示凭据。</span></div>';
  } else if (detailTab === 'log') {
    const text = x.log_md || '尚无校验日志，请先校验该源';
    $('drawer-body').innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>逐环节日志（log.md）</strong><button class="btn sm" id="drawer-copy-log">复制</button></div><div class="code-block">' + esc(text) + '</div>';
    $('drawer-copy-log').addEventListener('click', () => copyText(text, '已复制脱敏日志'));
  } else if (detailTab === 'prompt') {
    const text = x.prompt_md || '尚无 AI 求助 prompt，请先校验该源';
    $('drawer-body').innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>AI 求助 prompt（prompt.md）</strong><button class="btn sm" id="drawer-copy-prompt">一键复制</button></div><div class="code-block">' + esc(text) + '</div>';
    $('drawer-copy-prompt').addEventListener('click', () => copyText(text, '已复制 AI 求助 prompt'));
  } else {
    const text = JSON.stringify(x.source || toBookSource(x), null, 2);
    $('drawer-body').innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>书源 JSON</strong><button class="btn sm" id="drawer-copy-json">复制</button></div><div class="code-block">' + esc(text) + '</div>';
    $('drawer-copy-json').addEventListener('click', () => copyText(text, '已复制书源 JSON'));
  }
}
$('drawer-export').addEventListener('click', () => {
  if (!detailItem) return;
  download('source-' + detailItem.id + '.json', JSON.stringify(detailItem.source || toBookSource(detailItem), null, 2) + '\n');
  toast('已导出单条书源 JSON', 'ok');
});
document.querySelectorAll('#drawer-tabs .tab').forEach((t) => t.addEventListener('click', () => {
  detailTab = t.dataset.tab;
  document.querySelectorAll('#drawer-tabs .tab').forEach((v) => v.classList.toggle('active', v === t));
  renderDrawerBody();
}));
$('drawer-close').addEventListener('click', closeModals);
$('drawer-done').addEventListener('click', closeModals);
$('drawer-mask').addEventListener('click', closeModals);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePopover(); closeModals(); } });

// 导入弹窗
$('btn-import').addEventListener('click', () => { $('drawer-mask').classList.add('open'); $('import-modal').classList.add('open'); });
$('import-close').addEventListener('click', closeModals);
$('import-cancel').addEventListener('click', closeModals);
document.querySelectorAll('#import-modes button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#import-modes button').forEach((v) => v.classList.toggle('active', v === b));
  ['url','html','source'].forEach((m) => $('imp-' + m).classList.toggle('hidden', m !== b.dataset.mode));
}));
$('import-submit').addEventListener('click', async () => {
  const mode = document.querySelector('#import-modes button.active').dataset.mode;
  const payload = { mode };
  if (mode === 'url') payload.url = $('imp-url').value.trim();
  else if (mode === 'html') payload.html = $('imp-html').value.trim();
  else payload.source = $('imp-source').value.trim();
  if (!payload[mode]) return toast('请先填写导入内容', 'err');
  $('import-submit').disabled = true;
  try {
    const data = await api('/api/library/import', payload);
    selected.add(data.item.id);
    closeModals();
    await refreshLib();
    toast('✓ 已入库 #' + data.item.id + ' ' + data.item.name + '（只入库，不导出）', 'ok');
  } catch (e) { toast('入库失败：' + e.message, 'err'); }
  finally { $('import-submit').disabled = false; }
});

// 点击源库行 / 查重项 → 进入编辑书源界面（step2 完整 86 字段编辑器）
async function openEditor(id) {
  try {
    const data = await api('/api/library/' + id);
    const item = data.item;
    if (!item || !item.source) return toast('该记录缺少书源内容，无法编辑', 'err');
    editingId = item.id;
    state2.source = JSON.parse(JSON.stringify(item.source));
    state2.collapsed.clear();
    extractNotes = [];
    closeModals();
    renderFormFields();
    syncJsonFromForm();
    showView('step2');
    $('s2-title').textContent = '编辑书源 · #' + item.id + ' ' + (item.name || '');
    $('s2-desc').textContent = '直接修改源库中已有书源的规则；点右上角「保存到源库」或「一键提交校验」写回源库（规则变更会使成功时间失效）。';
    $('s2-callout-text').innerHTML = '正在编辑源库 <strong>#' + item.id + '</strong> ' + esc(item.name) + '（' + esc(item.url) + '）'
      + ' · ' + (item.successful ? '已校验成功' : esc(item.error_label || '未校验'))
      + (item.group_name ? ' · 分组：' + esc(item.group_name) : '')
      + '；改完点右上角提交，提交按钮已固定在页面最上方。';
    loadSimilar(item.source, item.id).catch(() => {});
  } catch (e) { toast('打开编辑失败：' + e.message, 'err'); }
}
function resetEditor() {
  editingId = null;
  state2.source = JSON.parse(JSON.stringify(EXAMPLE_SOURCE));
  state2.collapsed.clear();
  extractNotes = [];
  renderFormFields();
  syncJsonFromForm();
  $('s2-title').textContent = '单条制作 · 预览与修改';
  $('s2-desc').textContent = '检查草稿字段与规则，表单或 JSON 两种编辑方式实时同步。';
  $('s2-callout-text').textContent = '已按 BookSource 契约展开全部 8 个分区、86 个字段；未填项留空，可直接补全。修改规则会使该源的「成功时间」失效。';
  hideSimilar();
}
// 相似书源：并排对比当前输入与源库中所有相似书源
const SIMILAR_REASON_ZH = { exact_root: '同根 URL', same_rules: '规则签名一致', similar_url: 'URL 高相似', similar_name: '名称高相似', same_host: '同域名' };
function hideSimilar() {
  similarState = { current: null, items: [], excludeId: 0 };
  $('similar-card').classList.add('hidden');
  $('similar-merge-panel').classList.add('hidden');
}
async function loadSimilar(source, excludeId) {
  if (!source || !source.bookSourceUrl) { hideSimilar(); return; }
  try {
    const data = await api('/api/library/similar', { source, exclude_id: excludeId || 0, threshold: 0.6 });
    similarState = { current: source, items: data.items || [], excludeId: excludeId || 0 };
    renderSimilar();
  } catch (e) { hideSimilar(); }
}
function renderSimilar() {
  const items = similarState.items || [];
  if (!items.length) { hideSimilar(); return; }
  const cur = similarState.current || {};
  const TYPE_ZH = { 0: '小说', 1: '音频', 2: '漫画', 3: '文件', 4: '视频' };
  const curRules = { bookList: (cur.ruleSearch || {}).bookList, chapterList: (cur.ruleToc || {}).chapterList, content: (cur.ruleContent || {}).content };
  const ruleLines = (r) => ['搜索: ' + (r.bookList || '—'), '目录: ' + (r.chapterList || '—'), '正文: ' + (r.content || '—')]
    .map((t) => '<div class="cc-rule" title="' + esc(t) + '">' + esc(t) + '</div>').join('');
  const curCard = '<div class="compare-card current">'
    + '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="tag info">当前输入</span><span class="tag">' + esc(TYPE_ZH[cur.bookSourceType] || ('类型' + cur.bookSourceType)) + '</span></div>'
    + '<div class="cc-title" title="' + esc(cur.bookSourceName || '') + '">' + esc(cur.bookSourceName || '未命名草稿') + '</div>'
    + '<div class="cc-url" title="' + esc(cur.bookSourceUrl || '') + '">' + esc(cur.bookSourceUrl || '') + '</div>'
    + ruleLines(curRules) + '</div>';
  const itemCards = items.map((x) => {
    const reasons = (x.reasons || []).map((r) => '<span class="tag info">' + esc(SIMILAR_REASON_ZH[r] || r) + '</span>').join(' ');
    return '<div class="compare-card">'
      + '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="tag">#' + x.id + '</span>'
      + '<span class="tag ' + (x.successful ? 'ok' : 'warn') + '">' + esc(x.successful ? '已成功' : (x.error_label || '未校验')) + '</span>' + reasons + '</div>'
      + '<div class="cc-title" title="' + esc(x.name) + '">' + esc(x.name) + '</div>'
      + '<div class="cc-url" title="' + esc(x.url) + '">' + esc(x.url) + '</div>'
      + '<div class="hint">' + esc(x.group_name || '未分组') + ' · ' + esc(x.type_label) + '</div>'
      + ruleLines(x.rules || {})
      + '<div class="cc-foot"><button class="btn sm" data-edit-id="' + x.id + '">编辑</button><button class="btn sm ghost" data-detail-id="' + x.id + '">详情</button></div></div>';
  }).join('');
  $('similar-summary').textContent = '源库中有 ' + items.length + ' 条相似书源，可与当前输入并排对比；点「编辑」可直接打开该源';
  $('similar-list').innerHTML = curCard + itemCards;
  $('similar-merge-panel').classList.add('hidden');
  $('similar-card').classList.remove('hidden');
  document.querySelectorAll('#similar-list [data-edit-id]').forEach((b) => b.addEventListener('click', () => openEditor(Number(b.dataset.editId))));
  document.querySelectorAll('#similar-list [data-detail-id]').forEach((b) => b.addEventListener('click', () => openDetail(Number(b.dataset.detailId))));
}
$('similar-hide').addEventListener('click', () => $('similar-card').classList.add('hidden'));
$('similar-merge').addEventListener('click', async () => {
  const items = similarState.items || [];
  if (!items.length) return toast('当前没有相似书源可合并', 'err');
  try {
    const reasons = [...new Set(items.flatMap((x) => x.reasons || []))];
    const data = await api('/api/library/merge-prompt', { groups: [{ ids: items.map((x) => x.id), reasons, source: similarState.current }] });
    similarState.mergeIds = [...new Set([...items.map((x) => x.id), ...(editingId ? [editingId] : [])])];
    $('similar-merge-text').value = data.prompt;
    $('similar-apply-text').value = '';
    $('similar-apply-hint').textContent = '';
    $('similar-merge-panel').classList.remove('hidden');
    toast('✓ 已生成合并 prompt（当前输入 + ' + items.length + ' 条相似书源）', 'ok');
  } catch (e) { toast('生成合并 prompt 失败：' + e.message, 'err'); }
});
$('similar-merge-copy').addEventListener('click', () => copyText($('similar-merge-text').value, '已复制合并 prompt，可直接粘贴给 Agent'));
$('similar-merge-download').addEventListener('click', () => { download('merge-prompt.md', $('similar-merge-text').value); toast('已下载 merge-prompt.md', 'ok'); });
// 应用合并结果：用合并后的书源替换「当前编辑书源 + 相似书源」，并自动校验
$('similar-apply').addEventListener('click', async () => {
  const text = $('similar-apply-text').value.trim();
  if (!text) return toast('请先粘贴 Agent 返回的合并书源 JSON', 'err');
  let sources;
  try { sources = parseMergeJson(text); } catch (e) { return toast('JSON 解析失败：' + e.message, 'err'); }
  const source = sources[0];
  const ids = [...new Set([...(similarState.mergeIds || []), ...((similarState.items || []).map((x) => x.id)), ...(editingId ? [editingId] : [])])];
  if (ids.length && !window.confirm('将用合并结果替换 ' + ids.length + ' 条旧书源（#' + ids.join(' #') + '），并自动校验一次；旧记录会从本机源库删除（不改动 sources/*.json）。继续？')) return;
  const btn = $('similar-apply'); const label = btn.textContent;
  btn.disabled = true; btn.textContent = '替换并校验中…'; $('similar-apply-hint').textContent = '';
  try {
    const data = await api('/api/library/apply-merge', { groups: [{ ids, source }], validate: true });
    const a = (data.applied || [])[0];
    if (!a) throw new Error('未返回应用结果');
    const lib = a.library || a.item;
    $('similar-apply-hint').textContent = (a.replaced_ids.length ? '已替换 #' + a.replaced_ids.join(' #') + ' → ' : '已入库 ') + '#' + lib.id + ' ' + lib.name + '；' + applyResultSummary(lib);
    toast((a.replaced_ids.length ? '✓ 已替换 ' + a.replaced_ids.length + ' 条旧书源 → #' + lib.id : '✓ 已入库 #' + lib.id) + ' ' + lib.name + '，' + applyResultSummary(lib), lib.successful ? 'ok' : 'err');
    $('similar-apply-text').value = '';
    await refreshLib();
    await openEditor(lib.id);
  } catch (e) { toast('应用合并结果失败：' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = label; }
});

// 视图导航与向导交互
const VIEW_TITLES = { library: '源库管理', step1: '单条制作 · 输入', step2: '单条制作 · 预览与修改', step3: '单条制作 · 日志与 AI 求助' };
function showView(v) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
  $('crumb-title').textContent = (v === 'step2' && editingId) ? ('编辑书源 #' + editingId) : VIEW_TITLES[v];
  closePopover();
  window.scrollTo({ top: 0 });
  const sc = document.querySelector('.content');
  if (sc) sc.scrollTop = 0;
}
document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.view === 'step1') editingId = null;
  showView(b.dataset.view);
}));
$('s2-back').addEventListener('click', () => { resetEditor(); showView('step1'); });
document.querySelectorAll('#s1-modes button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#s1-modes button').forEach((v) => v.classList.toggle('active', v === b));
  ['url','html','source'].forEach((m) => $('s1-' + m).classList.toggle('hidden', m !== b.dataset.mode));
}));
$('s1-submit').addEventListener('click', async () => {
  const mode = document.querySelector('#s1-modes button.active').dataset.mode;
  const payload = { mode };
  if (mode === 'url') payload.url = $('s1-url-input').value.trim();
  else if (mode === 'html') payload.html = $('s1-html-input').value.trim();
  else payload.source = $('s1-source-input').value.trim();
  if (!payload[mode]) return toast('请先填写输入内容', 'err');
  $('s1-submit').disabled = true;
  try {
    const data = await api('/api/extract', payload);
    editingId = null;
    state2.source = data.source;
    state2.collapsed.clear();
    extractNotes = data.notes || [];
    $('s2-title').textContent = '单条制作 · 预览与修改';
    $('s2-desc').textContent = '检查草稿字段与规则，表单或 JSON 两种编辑方式实时同步。';
    $('s2-callout-text').textContent = extractNotes.length
      ? '提取说明：' + extractNotes.join('；') + '。已按 BookSource 契约展开全部 8 个分区、86 个字段；修改规则会使成功时间失效。'
      : '已按 BookSource 契约展开全部 8 个分区、86 个字段；修改规则会使成功时间失效。';
    renderFormFields();
    syncJsonFromForm();
    if (data.s0 && data.s0.length) toast('S0 字段提示：' + data.s0.join('；'), 'err');
    showView('step2');
    loadSimilar(data.source, 0).catch(() => {});
  } catch (e) { toast('提取失败：' + e.message, 'err'); }
  finally { $('s1-submit').disabled = false; }
});

function currentSource() {
  if (!$('s2-json-pane').classList.contains('hidden')) {
    try { state2.source = JSON.parse($('s2-json-editor').value); }
    catch (e) { throw new Error('JSON 解析失败：' + e.message); }
  }
  return state2.source;
}
async function submitValidate() {
  let source;
  try { source = currentSource(); } catch (e) { return toast(e.message, 'err'); }
  $('s2-submit').disabled = true;
  try {
    const payload = { source, extractNotes, scope: $('s3-scope-rules').checked ? 'rules_only' : 'full', goal: $('s3-goal').value.trim(), scriptProbe: $('lib-script-probe')?.checked === true };
    if (editingId) payload.libraryId = editingId;
    const data = await api('/api/validate', payload);
    step3 = { source, result: data.result, logMd: data.logMd, prompt: data.prompt };
    renderStep3();
    if (data.library) {
      await refreshLib();
      toast('✓ 已写回源库 #' + data.library.id + (data.result.disposition === 'ENABLE' ? '' : '；未通过原因已计入分组'), data.result.disposition === 'ENABLE' ? 'ok' : '');
    }
    showView('step3');
  } catch (e) { toast('校验失败：' + e.message, 'err'); }
  finally { $('s2-submit').disabled = false; }
}
$('s2-submit').addEventListener('click', submitValidate);
$('s2-save').addEventListener('click', async () => {
  let source;
  try { source = currentSource(); } catch (e) { return toast(e.message, 'err'); }
  $('s2-save').disabled = true;
  try {
    let data;
    if (editingId) data = await api('/api/library/update', { id: editingId, source });
    else {
      data = await api('/api/library/import', { mode: 'source', source });
      editingId = data.item.id;
    }
    const savedId = data.item ? data.item.id : editingId;
    await refreshLib();
    showView('step2');
    $('s2-title').textContent = '编辑书源 · #' + savedId + ' ' + (source.bookSourceName || '');
    $('crumb-title').textContent = '编辑书源 #' + savedId;
    $('s2-callout-text').innerHTML = '已保存到源库 <strong>#' + savedId + '</strong> ' + esc(source.bookSourceName || '')
      + (data.rules_changed === false ? '（规则未变化，成功时间保留）' : '（规则已变更，成功时间已失效，请重新校验）')
      + '；可继续修改或点右上角「一键提交校验」。';
    toast('✓ 已保存到源库 #' + savedId, 'ok');
    loadSimilar(source, savedId).catch(() => {});
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
  finally { $('s2-save').disabled = false; }
});
$('s3-revalidate').addEventListener('click', submitValidate);
$('s3-export').addEventListener('click', () => {
  if (!step3.source) return toast('请先完成校验', 'err');
  download('source.json', JSON.stringify(step3.source, null, 2) + '\n');
  toast('已导出单条书源 JSON', 'ok');
});

function renderStep3() {
  const r = step3.result;
  if (!r) return;
  const ok = r.disposition === 'ENABLE';
  $('s3-verdict-title').textContent = (r.disposition || 'REVIEW') + ' · ' + (r.verdict || 'unknown');
  $('s3-verdict-desc').textContent = ok ? '自动校验通过，可导入 KUreader；软失败不会自动禁用。'
    : '自动校验未通过/待复核：软失败（超时、脚本、鉴权）绝不自动禁用，请查看下方证据或生成 AI 求助 prompt。';
  $('s3-verdict-meta').textContent = '校验时间 ' + fmt(r.checked_at) + ' ｜ 耗时 ' + (r.duration_ms || 0) + 'ms ｜ 沙箱事件 ' + (r.sandbox_events || []).length;
  $('s3-verdict-tags').innerHTML = '<span class="tag ' + (ok ? 'ok' : 'warn') + '">all_four_pass=' + Boolean(r.all_four_pass) + '</span>'
    + '<span class="tag">酷阅分组：' + esc((r.kuyue_groups || []).join('、') || '无') + '（仅诊断）</span><span class="tag info">脱敏已通过</span>';
  const STAGE_ZH = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
  const STATUS_ZH = { passed: '● 通过', failed: '● 失败', needs_client_test: '● 需客户端实测', not_applicable: '○ 不适用', skipped: '○ 跳过' };
  $('s3-matrix').innerHTML = ['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
    const c = (r.stage_matrix || {})[k] || {};
    return '<div class="matrix-card"><div class="matrix-top"><span>' + STAGE_ZH[k] + '</span><span class="matrix-status">'
      + esc(STATUS_ZH[c.status] || c.status || '—') + '</span></div><div class="matrix-meta">'
      + (c.latency_ms || 0) + 'ms · ' + esc(c.reason || c.error_kind || '-') + '</div></div>';
  }).join('');
  $('s3-log').textContent = step3.logMd || '暂无日志';
  $('s3-prompt').value = step3.prompt || '';
}
$('s3-copy-log').addEventListener('click', () => copyText(step3.logMd || '', '已复制脱敏日志'));
$('s3-download-log').addEventListener('click', () => { download('log.md', step3.logMd || ''); toast('已下载 log.md', 'ok'); });
$('s3-copy-prompt').addEventListener('click', () => copyText($('s3-prompt').value, '已复制 AI 求助 prompt'));
$('s3-select-prompt').addEventListener('click', () => { $('s3-prompt').focus(); $('s3-prompt').select(); });
$('s3-download-prompt').addEventListener('click', () => { download('prompt.md', $('s3-prompt').value); toast('已下载 prompt.md', 'ok'); });
async function refreshPrompt() {
  if (!step3.source || !step3.result) return;
  try {
    const data = await api('/api/prompt', { source: step3.source, result: step3.result, extractNotes,
      scope: $('s3-scope-rules').checked ? 'rules_only' : 'full', goal: $('s3-goal').value.trim() });
    step3.prompt = data.prompt;
    $('s3-prompt').value = data.prompt;
  } catch (e) { toast('刷新 prompt 失败：' + e.message, 'err'); }
}
$('s3-scope-full').addEventListener('change', () => { if ($('s3-scope-full').checked) $('s3-scope-rules').checked = false; refreshPrompt(); });
$('s3-scope-rules').addEventListener('change', () => { if ($('s3-scope-rules').checked) $('s3-scope-full').checked = false; refreshPrompt(); });
$('s3-goal').addEventListener('change', refreshPrompt);
$('s3-ev-submit').addEventListener('click', async () => {
  let source;
  try { source = currentSource(); } catch (e) { return toast(e.message, 'err'); }
  $('s3-ev-submit').disabled = true;
  try {
    const data = await api('/api/evidence', { source, client: $('s3-ev-client').value.trim() || 'KUreader',
      result: $('s3-ev-result').value, notes: $('s3-ev-notes').value.trim(), confirmed_by: $('s3-ev-by').value.trim() });
    $('s3-ev-status').textContent = '✓ 已登记 ' + data.data.identity_key + '（升级需人工 --confirm）';
    toast('✓ 已登记客户端实测证据', 'ok');
  } catch (e) { $('s3-ev-status').textContent = e.message; toast('登记失败：' + e.message, 'err'); }
  finally { $('s3-ev-submit').disabled = false; }
});
// ===== 步骤 2：完整 BookSource 契约字段编辑器（8 个分区 / 80+ 字段） =====
const F = (k, label, type = 'text', opt = {}) => Object.assign({ k, label, type }, opt);
const FORM_SCHEMA = [
  { id: 'base', title: '基础信息', key: '', desc: '身份标识、入口地址与全局开关', fields: [
    F('bookSourceName', '书源名称', 'text', { req: 1, full: 1 }),
    F('bookSourceUrl', '站点地址', 'text', { req: 1, full: 1, hint: '以 http:// 或 https:// 开头，作为 identity_key 组成部分' }),
    F('bookSourceType', '书源类型', 'select', { req: 1, opts: [['0','0 小说'],['1','1 音频'],['2','2 漫画'],['3','3 文件'],['4','4 视频'],['8','8 其他']] }),
    F('bookSourceGroup', '分组', 'text', { hint: '多个分组用英文逗号分隔' }),
    F('bookSourceComment', '书源备注', 'text', { full: 1, hint: '仅说明，不参与规则求值' }),
    F('searchUrl', '搜索入口 searchUrl', 'area', { full: 1, hint: '支持 {{key}} / {{page}} 与 ,{"charset":"gbk"} 选项' }),
    F('exploreUrl', '发现入口 exploreUrl', 'area', { full: 1, hint: '可为 URL 或 JSON 分类数组（含 style）' }),
    F('bookUrlPattern', '详情页 URL 正则', 'mono', { full: 1, hint: '用于识别书籍详情页链接' }),
    F('weight', '权重 weight', 'num', { req: 1, hint: '契约必需数值，默认 0' }),
    F('customOrder', '自定义排序 customOrder', 'num'),
    F('lastUpdateTime', '更新时间戳 lastUpdateTime', 'num'),
    F('respondTime', '响应耗时 respondTime', 'num'),
    F('enabled', '启用该源 enabled', 'switch'),
    F('enabledExplore', '启用发现页 enabledExplore', 'switch'),
    F('enabledCookieJar', '启用 CookieJar', 'switch'),
    F('eventListener', '事件监听 eventListener', 'switch'),
    F('customButton', '自定义按钮 customButton', 'switch')
  ]},
  { id: 'search', title: '搜索规则', key: 'ruleSearch', desc: '搜索结果列表与字段映射', fields: [
    F('bookList', '结果列表', 'mono', { req: 1, full: 1 }),
    F('name', '书名', 'mono', { adv: 1 }),
    F('bookUrl', '书籍链接', 'mono'),
    F('author', '作者', 'mono'),
    F('kind', '分类', 'mono'),
    F('intro', '简介', 'mono'),
    F('coverUrl', '封面', 'mono'),
    F('wordCount', '字数', 'mono'),
    F('lastChapter', '最新章节', 'mono'),
    F('checkKeyWord', '关键词校验', 'mono', { adv: 1 }),
    F('updateTime', '更新时间', 'mono', { adv: 1 }),
    F('url', '搜索结果页地址', 'mono', { adv: 1 })
  ]},
  { id: 'book', title: '详情规则', key: 'ruleBookInfo', desc: '书籍详情页信息抽取', fields: [
    F('name', '书名', 'mono', { adv: 1 }),
    F('author', '作者', 'mono'),
    F('kind', '分类', 'mono'),
    F('intro', '简介', 'mono'),
    F('coverUrl', '封面', 'mono'),
    F('lastChapter', '最新章节', 'mono'),
    F('tocUrl', '目录页地址', 'mono'),
    F('wordCount', '字数', 'mono'),
    F('init', '初始化 JS', 'area', { full: 1, hint: '只读沙箱求值，联网脚本会被拦截' }),
    F('canReName', '允许重命名 canReName', 'switch'),
    F('downloadUrls', '下载链接', 'area', { full: 1 }),
    F('updateTime', '更新时间', 'mono', { adv: 1 })
  ]},
  { id: 'toc', title: '目录规则', key: 'ruleToc', desc: '章节列表、翻页与 VIP 判定', fields: [
    F('chapterList', '章节列表', 'mono', { req: 1, full: 1 }),
    F('chapterName', '章节名称', 'mono'),
    F('chapterUrl', '章节链接', 'mono'),
    F('nextTocUrl', '目录下一页', 'mono'),
    F('updateTime', '更新时间', 'mono'),
    F('isVip', 'VIP 判定', 'mono'),
    F('isVolume', '卷判定', 'mono'),
    F('isPay', '付费判定', 'mono'),
    F('preUpdateJs', '更新前 JS', 'area', { full: 1 }),
    F('formatJs', '格式化 JS', 'area', { full: 1 })
  ]},
  { id: 'content', title: '正文规则', key: 'ruleContent', desc: '正文抽取、净化与图片处理', fields: [
    F('content', '正文内容', 'mono', { req: 1, full: 1 }),
    F('imageStyle', '图片样式', 'mono'),
    F('themeAware', '主题感知 themeAware', 'switch'),
    F('nextContentUrl', '下一章地址', 'mono', { full: 1 }),
    F('replaceRegex', '正文替换正则', 'area', { full: 1, hint: '支持多行 replaceRegex / 替换规则' }),
    F('sourceRegex', '源码替换正则', 'area', { full: 1 }),
    F('webJs', '正文 Web JS', 'area', { full: 1 }),
    F('title', '正文标题', 'mono'),
    F('payAction', '付费动作', 'mono'),
    F('imageDecode', '图片解码', 'area', { full: 1 }),
    F('callBackJs', '回调 JS', 'area', { full: 1 })
  ]},
  { id: 'explore', title: '发现规则', key: 'ruleExplore', desc: '发现 / 分类页列表映射（enabledExplore=true 时生效）', fields: [
    F('bookList', '发现列表', 'mono', { full: 1 }),
    F('name', '书名', 'mono'),
    F('bookUrl', '书籍链接', 'mono'),
    F('author', '作者', 'mono'),
    F('kind', '分类', 'mono'),
    F('intro', '简介', 'mono'),
    F('coverUrl', '封面', 'mono'),
    F('wordCount', '字数', 'mono'),
    F('lastChapter', '最新章节', 'mono'),
    F('updateTime', '更新时间', 'mono', { adv: 1 })
  ]},
  { id: 'review', title: '评论规则', key: 'ruleReview', desc: '书评列表抽取（可选扩展）', fields: [
    F('content', '评论对象 JSON', 'area', { full: 1, hint: 'bookSource 中 ruleReview 可为对象，留空则不写入' })
  ]},
  { id: 'advanced', title: '登录与高级', key: '', desc: '请求头、登录态、JS 库、并发与安全边界', fields: [
    F('header', '请求头 header', 'area', { full: 1, hint: '切勿填入个人 Cookie / Token；输出自动脱敏 fail-closed' }),
    F('loginUrl', '登录地址 loginUrl', 'area', { full: 1, hint: 'JSON 格式，例如 {"url":"https://..."}' }),
    F('loginUi', '登录界面 loginUi', 'area', { full: 1 }),
    F('loginCheckJs', '登录检测 JS', 'area', { full: 1 }),
    F('loginJs', '登录 JS', 'area', { full: 1 }),
    F('jsLib', '公共 JS 库 jsLib', 'area', { full: 1, hint: '在只读 node:vm 沙箱内求值，禁止联网' }),
    F('concurrentRate', '并发速率 concurrentRate', 'mono', { full: 1 }),
    F('coverDecodeJs', '封面解码 JS', 'area', { full: 1 }),
    F('variableComment', '变量说明', 'area', { full: 1 }),
    F('exploreScreen', '发现筛选 exploreScreen', 'area', { full: 1 }),
    F('homepageModules', '首页模块 homepageModules', 'area', { full: 1 }),
    F('enabledSearch', '启用搜索 enabledSearch', 'switch'),
    F('enabledReview', '启用评论 enabledReview', 'switch')
  ]}
];

const EXAMPLE_SOURCE = {
  bookSourceName: '', bookSourceUrl: '', bookSourceType: 0, weight: 0,
  enabled: true, enabledExplore: false, enabledCookieJar: true, eventListener: false, customButton: false,
  ruleSearch: {}, ruleBookInfo: {}, ruleToc: {}, ruleContent: {}, ruleExplore: {}
};
const state2 = { source: JSON.parse(JSON.stringify(EXAMPLE_SOURCE)), collapsed: new Set(), filter: '' };
const fId = (s, f) => 'f2-' + (s.key || 'root') + '-' + f.k;
const fKey = (s, f) => (s.key ? s.key + '.' : '') + f.k;
function fGet(s, f) { const o = s.key ? (state2.source[s.key] || {}) : state2.source; return o ? o[f.k] : undefined; }
function fSet(s, f, v) {
  if (s.key) { state2.source[s.key] = state2.source[s.key] || {}; state2.source[s.key][f.k] = v; }
  else state2.source[f.k] = v;
}
function isFilled(s, f) {
  const v = fGet(s, f);
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}
function renderS0Bar() {
  const reqs = [];
  FORM_SCHEMA.forEach((s) => s.fields.forEach((f) => { if (f.req) reqs.push({ s, f }); }));
  const ok = reqs.filter((r) => isFilled(r.s, r.f)).length;
  const bad = ok < reqs.length;
  $('s0-bar').className = 's0-bar' + (bad ? ' invalid' : '');
  $('s0-bar').innerHTML = '<strong>S0 契约检查 ' + ok + '/' + reqs.length + ' 必填通过</strong>' +
    reqs.map((r) => '<span class="s0-chip">' + (isFilled(r.s, r.f) ? '✓ ' : '✗ ') + esc(fKey(r.s, r.f)) + '</span>').join('') +
    '<span class="hint" style="color:inherit;opacity:.8">建议：ruleSearch.name · ruleBookInfo.name</span>';
}
function renderFormFields() {
  const q = state2.filter.trim().toLowerCase();
  let shown = 0, total = 0;
  const html = FORM_SCHEMA.map((s) => {
    total += s.fields.length;
    const matched = q ? s.fields.filter((f) => (f.label + ' ' + fKey(s, f) + ' ' + (f.hint || '')).toLowerCase().includes(q)) : s.fields;
    if (q && !matched.length) return '';
    shown += matched.length;
    const filled = s.fields.filter((f) => isFilled(s, f)).length;
    const collapsed = !q && state2.collapsed.has(s.id);
    const body = matched.map((f) => {
      const id = fId(s, f), v = fGet(s, f), k = fKey(s, f);
      const badge = f.req ? '<span class="req">*</span>' : f.adv ? '<span class="adv">建议</span>' : '';
      const lab = '<label for="' + id + '">' + esc(f.label) + '<span class="field-key">' + esc(k) + '</span> ' + badge + '</label>';
      let control;
      if (f.type === 'switch') {
        control = '<div class="switch-row"><input type="checkbox" id="' + id + '" ' + (v ? 'checked' : '') + '><span>' + (v ? '已启用' : '未启用') + '</span></div>';
      } else if (f.type === 'select') {
        control = '<select id="' + id + '">' + f.opts.map(([ov, ol]) => '<option value="' + ov + '" ' + (String(v ?? '') === ov ? 'selected' : '') + '>' + ol + '</option>').join('') + '</select>';
      } else if (f.type === 'area') {
        control = '<textarea id="' + id + '" rows="3" class="mono" placeholder="留空则不写入 JSON">' + esc(v ?? '') + '</textarea>';
      } else {
        control = '<input id="' + id + '" type="' + (f.type === 'num' ? 'number' : 'text') + '" class="' + (f.type === 'mono' ? 'mono' : '') + '" value="' + esc(v ?? '') + '" placeholder="留空则不写入 JSON">';
      }
      return '<div class="form-field ' + (f.full || f.type === 'area' ? 'full' : '') + '">' + lab + control + (f.hint ? '<div class="fhint">' + esc(f.hint) + '</div>' : '') + '</div>';
    }).join('');
    return '<div class="form-section" id="sec-' + s.id + '">' +
      '<div class="form-section-head" data-toggle="' + s.id + '"><div class="form-section-title">' + esc(s.title) + '<span class="form-section-key">' + (s.key ? esc(s.key) : '顶层字段') + '</span></div>' +
      '<div style="display:flex;align-items:center;gap:10px"><span class="hint num">已填 ' + filled + '/' + s.fields.length + '</span><span class="hint">' + (collapsed ? '▸' : '▾') + '</span></div></div>' +
      '<div class="form-section-body ' + (collapsed ? 'hidden' : '') + '"><div class="form-grid">' + body + '</div></div></div>';
  }).join('');
  $('s2-sections').innerHTML = html || '<div class="empty-state"><div style="font-weight:600">没有匹配的字段</div><div class="hint" style="margin-top:4px">试试搜索「规则」「content」或清空搜索词</div></div>';
  $('s2-field-count').textContent = '显示 ' + shown + ' / ' + total + ' 个契约字段';
  FORM_SCHEMA.forEach((s) => s.fields.forEach((f) => {
    const el = $(fId(s, f));
    if (!el) return;
    el.addEventListener('input', () => {
      let v;
      if (f.type === 'switch') v = el.checked;
      else if (f.type === 'num') v = el.value === '' ? '' : Number(el.value);
      else v = el.value;
      fSet(s, f, v);
      if (f.type === 'switch') el.parentElement.querySelector('span').textContent = v ? '已启用' : '未启用';
      renderS0Bar();
      if (!$('s2-json-pane').classList.contains('hidden')) syncJsonFromForm();
    });
    if (f.type === 'select') el.addEventListener('change', () => el.dispatchEvent(new Event('input')));
  }));
  document.querySelectorAll('[data-toggle]').forEach((h) => h.addEventListener('click', () => {
    const id = h.dataset.toggle;
    const body = $('sec-' + id).querySelector('.form-section-body');
    if (state2.collapsed.has(id)) { state2.collapsed.delete(id); body.classList.remove('hidden'); h.lastElementChild.textContent = '▾'; }
    else { state2.collapsed.add(id); body.classList.add('hidden'); h.lastElementChild.textContent = '▸'; }
  }));
  $('s2-outline-list').innerHTML = FORM_SCHEMA.map((s) =>
    '<a href="#sec-' + s.id + '" data-jump="' + s.id + '"><span>' + esc(s.title) + '</span><span>' + s.fields.length + '</span></a>'
  ).join('');
  document.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const id = a.dataset.jump;
    if (state2.collapsed.has(id)) $('sec-' + id + ' [data-toggle]').click();
    $('sec-' + id).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  renderS0Bar();
}
function syncJsonFromForm() {
  const clean = (o) => {
    if (Array.isArray(o)) return o;
    if (o && typeof o === 'object') {
      const r = {};
      Object.entries(o).forEach(([k, v]) => {
        const c = clean(v);
        if (c !== null && c !== undefined && c !== '' && !(typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length)) r[k] = c;
      });
      return r;
    }
    return o;
  };
  $('s2-json-editor').value = JSON.stringify(clean(state2.source), null, 2);
}
$('s2-filter').addEventListener('input', (e) => { state2.filter = e.target.value; renderFormFields(); });
$('s2-expand-all').addEventListener('click', () => { state2.collapsed.clear(); renderFormFields(); });
$('s2-collapse-all').addEventListener('click', () => { FORM_SCHEMA.forEach((s) => state2.collapsed.add(s.id)); renderFormFields(); });
document.querySelectorAll('#s2-tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#s2-tabs button').forEach((v) => v.classList.toggle('active', v === b));
  const isForm = b.dataset.tab === 'form';
  $('s2-form-pane').classList.toggle('hidden', !isForm);
  $('s2-json-pane').classList.toggle('hidden', isForm);
  if (!isForm) syncJsonFromForm();
}));
$('s2-json-from-form').addEventListener('click', () => { syncJsonFromForm(); toast('已从表单同步完整 JSON', 'ok'); });
$('s2-json-apply').addEventListener('click', () => {
  try {
    const parsed = JSON.parse($('s2-json-editor').value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('顶层必须是书源对象');
    state2.source = parsed; state2.collapsed.clear(); renderFormFields();
    toast('✓ 已应用 JSON 到全部规则字段', 'ok');
  } catch (e) { toast('JSON 解析失败：' + e.message, 'err'); }
});
$('s2-paste-ai').addEventListener('click', () => {
  const text = window.prompt('粘贴 AI 返回的单条书源 JSON：');
  if (!text) return;
  try {
    const parsed = JSON.parse(text);
    state2.source = Array.isArray(parsed) ? parsed[0] : parsed;
    state2.collapsed.clear();
    renderFormFields();
    syncJsonFromForm();
    toast('✓ 已载入 AI 返回书源，请提交校验', 'ok');
  } catch (e) { toast('JSON 解析失败：' + e.message, 'err'); }
});
// ===== 分组管理弹窗 =====
function openGroupModal() {
  $('drawer-mask').classList.add('open');
  $('group-modal').classList.add('open');
  renderGroupModal();
}
function renderGroupModal() {
  const groups = groupStats.groups || [];
  $('gm-group-count').textContent = '共 ' + groups.length + ' 个';
  $('gm-sel-n').textContent = selected.size + ' 条';
  $('gm-group-list').innerHTML = groups.length ? groups.map((g, i) =>
    '<div class="gm-row" data-name="' + esc(g.name) + '">' +
      '<span class="gm-idx">' + (i + 1) + '</span>' +
      '<span class="gm-name" title="' + esc(g.name) + '">' + esc(g.name) + '</span>' +
      '<span class="gm-count num">' + g.count + '</span>' +
      '<button class="order-btn" data-act="up" title="上移分组"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
      '<button class="order-btn" data-act="down" title="下移分组"' + (i === groups.length - 1 ? ' disabled' : '') + '>↓</button>' +
      '<button class="link-btn" data-act="rename">改名</button>' +
      '<button class="link-btn" style="color:var(--danger)" data-act="delete">删除</button>' +
    '</div>'
  ).join('') : '<div class="gm-empty">还没有分组，先在上方新建一个吧</div>';
  const target = $('gm-delete-target');
  const prev = target.value;
  target.innerHTML = '<option value="">删除分组时：仅移除该标签</option>'
    + groups.map((g) => '<option value="' + esc(g.name) + '">迁移到：' + esc(g.name) + '</option>').join('');
  if (groups.some((g) => g.name === prev)) target.value = prev;
}
async function groupAction(body, msg) {
  try {
    const data = await api('/api/library/groups', body);
    groupStats = data.groups || groupStats;
    await refreshLib();
    renderGroupModal();
    toast('✓ ' + msg, 'ok');
  } catch (e) { toast('操作失败：' + e.message, 'err'); }
}
$('btn-group-manage').addEventListener('click', openGroupModal);
$('btn-group-manage-bar').addEventListener('click', openGroupModal);
$('btn-batch-group').addEventListener('click', () => { if (!selected.size) return toast('请先勾选要分组的书源', 'err'); openGroupModal(); $('gm-batch-name').focus(); });
$('group-close').addEventListener('click', closeModals);
$('group-done').addEventListener('click', closeModals);
$('gm-create').addEventListener('click', async () => {
  const inp = $('gm-new-name');
  const name = inp.value.trim();
  if (!name) return toast('请输入分组名', 'err');
  await groupAction({ action: 'create', name }, '已新建分组「' + name + '」');
  inp.value = '';
  $('gm-batch-name').value = name;
});
$('gm-new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('gm-create').click(); });
$('gm-apply').addEventListener('click', async () => {
  if (!selected.size) return toast('请先勾选要分组的书源', 'err');
  const group = $('gm-batch-name').value.trim();
  if (!group) return toast('请选择或输入分组名', 'err');
  const action = $('gm-action').value;
  try {
    const data = await api('/api/library/group/batch', { ids: [...selected], action, group });
    groupStats = data.groups || groupStats;
    await refreshLib();
    renderGroupModal();
    toast('✓ 已对 ' + data.updated + ' 条书源应用分组「' + group + '」，成功时间未变动', 'ok');
  } catch (e) { toast('批量分组失败：' + e.message, 'err'); }
});
$('gm-group-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const row = btn.closest('.gm-row');
  const name = row.dataset.name;
  const act = btn.dataset.act;
  const names = (groupStats.groups || []).map((g) => g.name);
  const idx = names.indexOf(name);
  if (act === 'up' || act === 'down') {
    const to = idx + (act === 'up' ? -1 : 1);
    if (to < 0 || to >= names.length) return;
    const next = [...names];
    [next[idx], next[to]] = [next[to], next[idx]];
    await groupAction({ action: 'reorder', ordered_names: next }, '已调整分组顺序');
  } else if (act === 'rename') {
    const span = row.querySelector('.gm-name');
    if (!span || span.querySelector('input')) return;
    const input = document.createElement('input');
    input.value = name;
    span.replaceWith(input);
    input.focus(); input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const to = input.value.trim();
      if (!save || !to || to === name) { renderGroupModal(); return; }
      await groupAction({ action: 'rename', from: name, to }, '已把分组「' + name + '」改名为「' + to + '」');
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') finish(true);
      if (ev.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  } else if (act === 'delete') {
    const moveTo = $('gm-delete-target').value;
    const msg = '确认删除分组「' + name + '」？' + (moveTo ? '组内书源将迁移到「' + moveTo + '」。' : '仅从书源移除该分组标签，不删除书源。');
    if (!window.confirm(msg)) return;
    await groupAction({ action: 'delete', name, move_to: moveTo }, '已删除分组「' + name + '」');
  }
});

renderFormFields();

refreshLib().catch((e) => toast('加载源库失败：' + e.message, 'err'));
const initialView = location.hash.replace('#', '');
if (VIEW_TITLES[initialView]) showView(initialView);
