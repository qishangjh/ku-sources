/** 源库主视图：表格、侧栏筛选、排序、列宽、批量校验与导出 */
import { COLS, FILTERS, ICONS, $, api, download, esc, fmt, fmtShort, freshnessOf, isDue, splitTags, toast } from './utils.js';
import { state, resetWidths, saveWidths } from './state.js';
import { actions } from './bridge.js';

export async function refreshLib() {
  const data = await api('/api/library?days=' + activeDays() + '&sort=' + encodeURIComponent(state.sortMode));
  state.items = data.items || [];
  state.stats = data.stats || state.stats;
  if (data.groups) state.groupStats = data.groups;
  const valid = new Set(state.items.map((x) => x.id));
  [...state.selected].forEach((id) => { if (!valid.has(id)) state.selected.delete(id); });
  actions.renderAll();
}

function activeDays() { return state.filters.status.startsWith('due') ? Number(state.filters.status.slice(3)) : state.days; }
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
  const q = String(state.filters.search || '').trim().toLowerCase();
  return state.items.filter((x) => ['status', 'group', 'type', 'auto'].every((col) => col === ignoreCol || matchCol(x, col, state.filters[col])) && matchSearch(x, q));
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
function filterLabel(col) {
  const key = state.filters[col];
  if (key === 'all') return '';
  if (col === 'status') return (FILTERS.find((f) => f.key === key)?.label || key).replace('（成功时间为空）', '');
  if (col === 'group') return '分组：' + (key === '__empty__' ? '（空分组）' : key);
  if (col === 'auto') return '标签：' + key;
  if (col === 'type') return '类型：' + key;
  return key;
}
function hasActiveFilter() { return ['status', 'group', 'type', 'auto'].some((c) => state.filters[c] !== 'all') || Boolean(state.filters.search); }

function bindResize(el) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const key = el.dataset.col;
    const col = COLS.find((c) => c.key === key);
    const startX = e.clientX, startW = state.widths[key];
    el.classList.add('dragging');
    const onMove = (ev) => {
      state.widths[key] = Math.max(col.min, startW + ev.clientX - startX);
      $('lib-cols').querySelectorAll('col')[COLS.indexOf(col)].style.width = state.widths[key] + 'px';
      $('lib-table').style.width = Math.max(1200, COLS.reduce((s, c) => s + state.widths[c.key], 0)) + 'px';
    };
    const onUp = () => {
      el.classList.remove('dragging');
      saveWidths();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      toast('列宽已保存', 'ok');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}

export function renderHead() {
  $('lib-cols').innerHTML = COLS.map((c) => '<col style="width:' + state.widths[c.key] + 'px">').join('');
  // 表格宽度随列宽之和自适应；不再硬性拉宽到 1300px，否则标准屏下「操作」列会被挤出视口
  $('lib-table').style.width = Math.max(1024, COLS.reduce((s, c) => s + state.widths[c.key], 0)) + 'px';
  const all = filtered();
  const allSel = all.length > 0 && all.every((x) => state.selected.has(x.id));
  $('lib-thead').innerHTML = COLS.map((c) => {
    let inner;
    if (c.key === 'check') inner = '<div class="th-inner align-center"><input type="checkbox" id="check-all" ' + (allSel ? 'checked' : '') + ' title="全选/取消当前筛选结果"></div>';
    else if (c.key === 'order') inner = '<div class="th-inner align-center"><span class="th-label">顺序</span></div>';
    else if (c.filter) {
      const active = state.filters[c.filter] !== 'all';
      inner = '<div class="th-inner"><span class="th-label">' + esc(c.label.replace('（可改）', '')) + '</span><button class="filter-btn ' + (active ? 'active' : '') + '" data-filter-col="' + c.filter + '" title="按' + esc(c.label) + '筛选">' + ICONS.filter + '</button></div>'
        + (active ? '<span class="th-badge">' + esc(filterLabel(c.filter)) + '</span>' : '');
    } else inner = '<div class="th-inner"><span class="th-label">' + esc(c.label) + '</span></div>';
    return '<th style="width:' + state.widths[c.key] + 'px">' + inner + (c.fixed ? '' : '<span class="col-resizer" data-col="' + c.key + '" title="拖动调整列宽"></span>') + '</th>';
  }).join('');
  const ca = $('check-all');
  ca.indeterminate = !allSel && all.some((x) => state.selected.has(x.id));
  ca.addEventListener('change', (e) => {
    all.forEach((x) => { if (e.target.checked) state.selected.add(x.id); else state.selected.delete(x.id); });
    actions.renderAll();
  });
  document.querySelectorAll('[data-filter-col]').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); openFilterPopover(btn, btn.dataset.filterCol); }));
  document.querySelectorAll('.col-resizer').forEach(bindResize);
}

async function saveOrder(orderedIds) {
  if (state.sortMode !== 'manual') {
    state.sortMode = 'manual';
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
      state.dragId = id;
      tr.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', String(id)); } catch (_) {}
    });
    tr.addEventListener('dragover', (e) => {
      if (state.dragId === null || state.dragId === id) return;
      e.preventDefault();
      tr.classList.add('drag-over');
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('drag-over'));
    tr.addEventListener('drop', (e) => {
      e.preventDefault();
      tr.classList.remove('drag-over');
      if (state.dragId === null || state.dragId === id) return;
      const next = ids.filter((x) => x !== state.dragId);
      const at = next.indexOf(id);
      next.splice(pos < ids.indexOf(id) ? at + 1 : at, 0, state.dragId);
      state.dragId = null;
      saveOrder(next);
    });
    tr.addEventListener('dragend', () => {
      state.dragId = null;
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

export function renderBody() {
  const rows = filtered();
  if (!rows.length) {
    $('lib-tbody').innerHTML = '<tr><td colspan="' + COLS.length + '"><div class="empty-state"><div class="empty-ico">' + ICONS.empty + '</div><div style="font-weight:600;color:var(--ink-2)">当前筛选下没有书源</div><div class="hint" style="margin-top:4px">可切换左侧分组 / 快捷视图，或清空筛选查看全部</div><button class="btn sm" style="margin-top:12px" id="empty-clear">清除筛选</button></div></td></tr>';
    $('empty-clear').addEventListener('click', () => clearFilters());
    return;
  }
  $('lib-tbody').innerHTML = rows.map((r, i) => {
    const errCls = r.successful ? '' : (r.disposition === 'QUARANTINE' ? 'danger' : r.disposition === 'REVIEW' ? 'warn' : '');
    const errText = r.successful ? '—' : esc(r.error_label || '—');
    const freshness = freshnessOf(r, 3);
    const freshTag = freshness === 'rules_changed'
      ? '<div class="fresh-tag warn" title="规则已变更，需重新校验">规则已变更</div>'
      : freshness === 'overdue'
        ? '<div class="fresh-tag warn" title="超过 3 天未成功校验，或从未成功">校验过期</div>'
        : '';
    return '<tr class="' + (state.selected.has(r.id) ? 'selected' : '') + '" data-id="' + r.id + '">' +
      '<td style="text-align:center"><input type="checkbox" class="row-check" value="' + r.id + '" ' + (state.selected.has(r.id) ? 'checked' : '') + '></td>' +
      '<td><div class="order-cell"><span class="drag-handle" title="按住拖动调整顺序（导出顺序同步）">⋮⋮</span>' +
        '<button class="order-btn" data-dir="-1" title="上移一位"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button class="order-btn" data-dir="1" title="下移一位"' + (i === rows.length - 1 ? ' disabled' : '') + '>↓</button></div></td>' +
      '<td class="id-cell">' + r.id + '</td>' +
      '<td><div class="cell-ellipsis name-cell" title="' + esc(r.name) + '">' + esc(r.name) + '</div></td>' +
      '<td><input class="group-input" data-id="' + r.id + '" list="group-datalist" value="' + esc(r.group_name || '') + '" placeholder="填写分组" title="可输入或从已有分组选择，Enter 保存，不影响成功时间"></td>' +
      '<td><span class="tag">' + esc(r.type_label) + '</span></td>' +
      '<td><span class="tag ' + errCls + '" title="' + esc(r.error_type || '') + '">' + errText + '</span></td>' +
      '<td><div class="url-main" title="' + esc(r.url) + '">' + esc(r.url) + '</div><div class="url-sub">' + esc(r.origin) + (r.template ? ' · ' + esc(r.template) : '') + '</div></td>' +
      '<td class="time-cell ' + (r.last_checked_at ? '' : 'empty') + '" title="' + esc(fmt(r.last_checked_at)) + '">' + fmtShort(r.last_checked_at) + freshTag + '</td>' +
      '<td>' + (r.last_validated_at
        ? '<span class="success-time" title="' + esc(fmt(r.last_validated_at)) + '">' + ICONS.check + fmtShort(r.last_validated_at) + '</span>'
        : '<span class="time-cell empty" title="最后成功校验时间为空">— 未成功</span>') + '</td>' +
      '<td><button class="link-btn edit-btn" data-id="' + r.id + '">编辑</button><button class="link-btn detail-btn" data-id="' + r.id + '">详情</button><button class="link-btn repair-btn" data-id="' + r.id + '" title="重新抓取网页并尝试修复规则">修复</button><button class="link-btn recheck-btn" data-id="' + r.id + '" title="单条重新校验">刷新</button></td>' +
    '</tr>';
  }).join('');
  document.querySelectorAll('.row-check').forEach((box) => box.addEventListener('change', () => {
    const id = Number(box.value);
    if (box.checked) state.selected.add(id); else state.selected.delete(id);
    actions.renderAll();
  }));
  document.querySelectorAll('.group-input').forEach((inp) => {
    inp.addEventListener('change', () => saveGroup(inp));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') inp.blur();
      if (e.key === 'Escape') { inp.value = state.items.find((x) => x.id === Number(inp.dataset.id)).group_name || ''; inp.blur(); }
    });
  });
  document.querySelectorAll('.detail-btn').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); actions.openDetail(Number(btn.dataset.id)); }));
  document.querySelectorAll('.edit-btn').forEach((btn) => btn.addEventListener('click', (e) => { e.stopPropagation(); actions.openEditor(Number(btn.dataset.id)); }));
  document.querySelectorAll('.repair-btn').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    repairOne(Number(btn.dataset.id), btn);
  }));
  document.querySelectorAll('.recheck-btn').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    recheckOne(Number(btn.dataset.id), btn);
  }));
  // 点击整行（非勾选框 / 分组输入 / 按钮）即可跳转到编辑书源界面
  document.querySelectorAll('#lib-tbody tr[data-id]').forEach((tr) => tr.addEventListener('click', (e) => {
    if (e.target.closest('input,button,a,select,textarea,label,.drag-handle')) return;
    actions.openEditor(Number(tr.dataset.id));
  }));
  bindOrderEvents(rows);
  syncRowActionButtons();
}
async function saveGroup(inp) {
  const id = Number(inp.dataset.id);
  try {
    const data = await api('/api/library/group', { id, group: inp.value.trim() });
    const idx = state.items.findIndex((x) => x.id === id);
    if (idx >= 0) state.items[idx] = { ...state.items[idx], ...data.item };
    if (data.groups) state.groupStats = data.groups;
    inp.value = data.item.group_name || '';
    renderSidebar();
    toast('✓ 已保存 #' + id + ' 分组「' + (data.item.group_name || '空') + '」，成功时间未变动', 'ok');
  } catch (e) {
    const old = state.items.find((x) => x.id === id);
    inp.value = old ? (old.group_name || '') : '';
    toast('保存分组失败：' + e.message, 'err');
  }
}

export function renderSidebar() {
  const groups = state.groupStats.groups || [];
  const autos = state.groupStats.auto_tags || [];
  const total = state.stats.total ?? state.items.length;
  const ok = state.stats.successful ?? state.items.filter((x) => x.successful === true).length;
  const audit = state.items.filter((x) => splitTags(x.group_name).some((t) => t.startsWith('审核:'))).length;
  const quick = [
    { col: 'status', key: 'all', label: '全部书源', count: total, dot: '' },
    { col: 'status', key: 'success', label: '已校验成功', count: ok, dot: 'ok' },
    { col: 'status', key: 'due3', label: '待重测（3 天）', count: state.items.filter((x) => isDue(x, 3)).length, dot: 'warn' },
    { col: 'status', key: 'audit', label: '审核中', count: audit, dot: 'info' },
    { col: 'status', key: 'ungrouped', label: '未分组', count: state.groupStats.ungrouped ?? 0, dot: '' },
  ];
  $('sidebar-quick').innerHTML = quick.map((q) =>
    '<button class="side-filter ' + (state.filters[q.col] === q.key && state.filters.group === 'all' && state.filters.auto === 'all' ? 'active' : '') + '" data-col="' + q.col + '" data-key="' + esc(q.key) + '"><span class="sf-dot ' + q.dot + '"></span><span class="sf-name">' + esc(q.label) + '</span><span class="sf-count num">' + q.count + '</span></button>'
  ).join('');
  $('sidebar-group-count').textContent = groups.length ? '(' + groups.length + ')' : '';
  $('sidebar-groups').innerHTML = groups.map((g) =>
    '<button class="side-filter sub ' + (state.filters.group === g.name ? 'active' : '') + '" data-col="group" data-key="' + esc(g.name) + '" title="按分组「' + esc(g.name) + '」筛选"><span class="sf-dot"></span><span class="sf-name">' + esc(g.name) + '</span><span class="sf-count num">' + g.count + '</span></button>'
  ).join('') || '<div class="hint" style="padding:4px 12px">暂无分组，点「管理分组」新建</div>';
  $('sidebar-auto').innerHTML = autos.map((g) =>
    '<button class="side-filter sub tiny ' + (state.filters.auto === g.name ? 'active' : '') + '" data-col="auto" data-key="' + esc(g.name) + '" title="' + esc(g.name) + '"><span class="sf-dot ' + (g.kind === 'fail' ? 'warn' : 'info') + '"></span><span class="sf-name">' + esc(g.name) + '</span><span class="sf-count num">' + g.count + '</span></button>'
  ).join('') || '<div class="hint" style="padding:4px 12px">暂无自动标签</div>';
  const dl = groups.map((g) => '<option value="' + esc(g.name) + '"></option>').join('');
  const d1 = $('group-datalist'), d2 = $('gm-datalist');
  if (d1) d1.innerHTML = dl;
  if (d2) d2.innerHTML = dl;
  document.querySelectorAll('#sidebar-nav .side-filter').forEach((btn) => btn.addEventListener('click', () => {
    const col = btn.dataset.col, key = btn.dataset.key;
    state.filters = { status: 'all', group: 'all', type: 'all', auto: 'all', search: state.filters.search };
    state.filters[col] = key;
    actions.renderAll();
    closePopover();
    if (col !== 'status' || key.startsWith('due')) refreshLib().catch((e) => toast('刷新统计失败：' + e.message, 'err'));
  }));
}
function renderStats() {
  const total = state.stats.total ?? state.items.length;
  const ok = state.stats.successful ?? state.items.filter((x) => x.successful === true).length;
  const d = activeDays();
  const due = d === 3 ? (state.stats.due_not_successful_within_days ?? state.items.filter((x) => isDue(x, d)).length)
    : state.items.filter((x) => isDue(x, d)).length;
  const last = state.stats.last_checked_at || state.items.reduce((m, x) => (x.last_checked_at && x.last_checked_at > m ? x.last_checked_at : m), '');
  $('st-total').textContent = total;
  $('st-success').textContent = ok;
  $('st-due-label').textContent = d + ' 天前未成功';
  $('st-due').textContent = due;
  $('st-due-foot').textContent = '对应统计 days=' + d;
  $('st-last').textContent = fmt(last).slice(0, 16);
  $('top-last-check').textContent = '最近校验 ' + fmt(last).slice(0, 16);
  $('nav-lib-count').textContent = total;
  $('days-tag').textContent = d + ' 天';
  document.querySelectorAll('.stat.clickable').forEach((b) => b.classList.toggle('active', state.filters.status === b.dataset.stat));
}
export function renderCounts() {
  const f = filtered().length;
  $('cnt-sel').textContent = state.selected.size;
  $('cnt-filtered').textContent = f;
  $('cnt-total').textContent = state.stats.total ?? state.items.length;
  $('vsel-n').textContent = '(' + state.selected.size + ')';
  $('esel-n').textContent = '(' + state.selected.size + ')';
  $('dsel-n').textContent = '(' + state.selected.size + ')';
  $('gsel-n').textContent = '(' + state.selected.size + ')';
  const noSel = state.selected.size === 0;
  ['btn-validate-selected','btn-export-selected','btn-delete-selected','btn-batch-group'].forEach((id) => {
    $(id).disabled = noSel || state.validating;
    $(id).title = noSel ? '请先勾选书源' : '';
  });
  ['btn-validate-all','btn-validate-due','btn-export-success','btn-select-all','btn-clear-sel','btn-reset-width','btn-import','btn-refresh','btn-dedupe','btn-group-manage','btn-group-manage-bar','lib-sort'].forEach((id) => { if ($(id)) $(id).disabled = state.validating; });
  $('btn-stop-validate').disabled = !state.validating;
  const chip = $('filter-chip');
  chip.classList.toggle('hidden', !hasActiveFilter());
  const parts = ['status', 'group', 'type', 'auto'].map(filterLabel).filter(Boolean);
  if (state.filters.search) parts.push('搜索：' + state.filters.search);
  $('filter-chip-text').textContent = '筛选：' + (parts.join(' · ') || '全部');
  $('order-hint').textContent = state.sortMode === 'manual'
    ? '手动顺序：拖动行首 ⋮⋮ 或点 ↑↓ 调整顺序，导出的书源顺序与此处一致'
    : '当前按「' + ($('lib-sort').selectedOptions[0]?.textContent || state.sortMode) + '」查看；切回「手动顺序」后可拖拽或用 ↑↓ 调整';
}
export function renderAll() { renderHead(); renderBody(); renderSidebar(); renderStats(); renderCounts(); }

export async function setFilter(col, key) {
  state.filters[col] = key;
  if (col === 'status' && key.startsWith('due')) state.days = Number(key.slice(3));
  actions.renderAll();
  closePopover();
  try { await refreshLib(); } catch (e) { toast('刷新统计失败：' + e.message, 'err'); }
}
export async function clearFilters() {
  state.filters = { status: 'all', group: 'all', type: 'all', auto: 'all', search: '' };
  $('top-search').value = '';
  $('top-search-clear').classList.add('hidden');
  actions.renderAll(); closePopover();
  try { await refreshLib(); } catch (e) { toast('刷新统计失败：' + e.message, 'err'); }
}
export function openFilterPopover(anchor, col) {
  const pop = $('filter-pop');
  state.popoverCol = col;
  const opts = col === 'status' ? FILTERS.map((f) => ({ key: f.key, label: f.label, count: filterCount('status', f.key) }))
    : [{ key: 'all', label: '全部', count: filtered(col).length },
      ...distinctOptions(col).map((o) => ({ ...o, count: filterCount(col, o.key) }))];
  const searchable = col === 'group';
  const renderOpts = (list) => '<button class="pop-opt ' + (list.key === state.filters[col] ? ' active' : '') + '" data-key="' + esc(list.key) + '"><span class="pop-radio"></span><span>' + esc(list.label) + '</span><span class="pop-count num">' + list.count + '</span></button>';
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
export function closePopover() { $('filter-pop').classList.add('hidden'); state.popoverCol = null; }

document.addEventListener('click', (e) => {
  if (!$('filter-pop').contains(e.target) && !e.target.closest('[data-filter-col]')) closePopover();
});
$('table-scroll').addEventListener('scroll', closePopover);
$('chip-clear').addEventListener('click', clearFilters);
document.querySelectorAll('.stat.clickable').forEach((b) => b.addEventListener('click', () => setFilter('status', b.dataset.stat)));
$('top-search').addEventListener('input', (e) => {
  const q = e.target.value;
  $('top-search-clear').classList.toggle('hidden', !q);
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => { state.filters.search = q; actions.renderAll(); }, 180);
});
$('top-search-clear').addEventListener('click', () => {
  $('top-search').value = ''; $('top-search-clear').classList.add('hidden');
  state.filters.search = ''; actions.renderAll();
});
$('lib-sort').addEventListener('change', (e) => {
  state.sortMode = e.target.value;
  refreshLib().catch((err) => toast('切换排序失败：' + err.message, 'err'));
});
$('btn-reset-width').addEventListener('click', () => {
  resetWidths();
  renderHead();
  toast('已恢复默认列宽', 'ok');
});
$('btn-select-all').addEventListener('click', () => { filtered().forEach((x) => state.selected.add(x.id)); actions.renderAll(); toast('已全选当前筛选的 ' + filtered().length + ' 条书源'); });
$('btn-clear-sel').addEventListener('click', () => { state.selected.clear(); actions.renderAll(); });

$('btn-export-success').addEventListener('click', async () => {
  try {
    const data = await api('/api/library/export', { scope: 'successful' });
    download('sources-successful.json', JSON.stringify(data.items, null, 2) + '\n');
    toast('✓ 已导出 ' + data.count + ' 条已校验成功书源', 'ok');
  } catch (e) { toast('导出失败：' + e.message, 'err'); }
});
$('btn-export-selected').addEventListener('click', async () => {
  if (!state.selected.size) return toast('请先勾选要导出的书源', 'err');
  try {
    const data = await api('/api/library/export', { scope: 'selected', ids: [...state.selected] });
    download('sources-selected.json', JSON.stringify(data.items, null, 2) + '\n');
    toast('✓ 已导出选中的 ' + data.count + ' 条书源', 'ok');
  } catch (e) { toast('导出失败：' + e.message, 'err'); }
});

/** 单条操作互斥：避免连点「修复/刷新」撞上服务端 409 锁 */
let rowBusy = false;
function syncRowActionButtons() {
  const busy = state.validating || rowBusy;
  document.querySelectorAll('.repair-btn').forEach((b) => { b.disabled = busy; if (!busy) b.textContent = '修复'; });
  document.querySelectorAll('.recheck-btn').forEach((b) => { b.disabled = busy; if (!busy) b.textContent = '刷新'; });
}

/** 单条重新校验：复用已测试的 /api/library/validate 契约，完成后刷新该行新鲜度 */
async function recheckOne(id, btn) {
  if (state.validating || rowBusy) return toast('已有校验或修复任务进行中，请等待完成', 'err');
  rowBusy = true;
  syncRowActionButtons();
  btn.textContent = '校验中…';
  try {
    await api('/api/library/validate', { scope: 'selected', ids: [id], workers: 1 });
    await refreshLib();
    toast(`已重新校验 #${id}`, 'ok');
  } catch (e) {
    toast('重新校验失败：' + e.message, 'err');
  } finally {
    rowBusy = false;
    syncRowActionButtons();
  }
}

/** 单条修复：重抓网页 → 产出保守/重抓两种候选 → 校验通过才写库；未通过时可在弹窗选候选微调 */
let repairContext = null;
function renderRepairCandidate(c, d) {
  const label = esc(c.label || c.key);
  const status = c.ok ? '<span class="tag ok">校验通过</span>' : '<span class="tag warn">未通过</span>';
  const chosen = c.chosen ? ' <span class="tag info">已写库</span>' : '';
  const fail = c.result && c.result.error_kind ? ' · 原因：' + esc((d.error_label || c.result.error_kind) + (c.failed_stages && c.failed_stages.length ? '（' + c.failed_stages.join('、') + '）' : '')) : '';
  const fields = (c.replaced || []).map((x) => '<code>' + esc(x.field) + '</code>').join('、') || '无规则变更';
  return `<div class="repair-cand">
    <div class="repair-cand-head"><strong>${label}</strong>${status}${chosen}
      <button class="link-btn" data-repair-key="${esc(c.key)}" style="margin-left:auto">载入到编辑器</button></div>
    <div class="ops-meta" style="margin:6px 0 0">替换：${fields}${fail}</div>
  </div>`;
}
function renderRepairBody(d) {
  const ok = Boolean(d.ok && d.saved_to_library);
  const parts = [`<div class="callout ${ok ? '' : 'warn'}"><span>${esc(d.message || '')}</span></div>`];
  parts.push(`<div class="ops-meta">站点可达：${d.site_reachable === false ? '否' : '是'}`
    + (d.template ? ' · 命中模板：' + esc(d.template) : '') + '</div>');
  if (Array.isArray(d.candidates) && d.candidates.length) {
    parts.push('<div class="repair-cand-list">' + d.candidates.map((c) => renderRepairCandidate(c, d)).join('') + '</div>');
  } else if (d.site_reachable === false) {
    parts.push('<p class="hint" style="margin:0">站点当前无法访问，无法自动修复；可稍后重试，或进入编辑器手工调整规则。</p>');
  }
  return parts.join('');
}
async function repairOne(id, btn) {
  if (state.validating || rowBusy) return toast('已有校验或修复任务进行中，请等待完成', 'err');
  rowBusy = true;
  syncRowActionButtons();
  btn.textContent = '修复中…';
  try {
    const d = await api('/api/library/repair', { id });
    await refreshLib();
    if (d.ok && d.saved_to_library) {
      const strategy = d.chosen_strategy === 'conservative' ? '保守修复' : '重抓替换';
      return toast('✓ 已重抓网页并修复 #' + id + '（' + strategy + '），校验通过已写库', 'ok');
    }
    repairContext = { id, candidates: Object.fromEntries((d.candidates || []).map((c) => [c.key, c.candidate])) };
    $('repair-body').innerHTML = renderRepairBody(d);
    $('repair-modal').classList.add('open');
  } catch (e) {
    const busy = /进行中|BUSY|409/.test(e.message || '');
    toast(busy ? '已有校验/修复任务进行中，请等当前任务完成后再点修复' : '修复失败：' + e.message, 'err');
  } finally {
    rowBusy = false;
    syncRowActionButtons();
  }
}
$('repair-close').addEventListener('click', () => actions.closeModals());
$('repair-cancel').addEventListener('click', () => actions.closeModals());
$('repair-body').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-repair-key]');
  if (!btn || !repairContext) return;
  const candidate = repairContext.candidates[btn.dataset.repairKey];
  if (candidate) actions.openEditor(repairContext.id, candidate);
});

export async function runValidate(scope) {
  if (state.validating) return;
  const scopeLabel = scope === 'selected' ? '校验选中' : scope === 'due' ? '校验窗口内未成功' : '校验全部';
  const total = scope === 'all' ? (state.stats.total ?? state.items.length)
    : scope === 'due' ? (state.stats.due_not_successful_within_days ?? state.items.filter((x) => isDue(x, activeDays())).length)
      : state.selected.size;
  if (!total) return toast('当前范围没有需要校验的书源');
  state.validating = true;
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
          const idx = state.items.findIndex((x) => x.id === fresh.id);
          if (idx >= 0) { state.items[idx] = { ...state.items[idx], ...fresh }; touched = true; }
        }
        if (touched) actions.renderAll();
      }
    } catch (_) {
      $('progress-meta').textContent = '已用时 ' + elapsed() + ' · 正在校验…';
    }
  }, 700);
  try {
    const data = await api('/api/library/validate', { scope, ids: [...state.selected], days: activeDays(), workers: Number($('lib-workers').value) || 4, scriptProbe: $('lib-script-probe')?.checked === true });
    $('progress-fill').style.width = '100%';
    $('progress-num').textContent = data.total + ' / ' + data.total;
    await refreshLib();
    toast((data.stopped ? '⏹ 已停止：完成 ' + data.completed + ' / ' + data.total + ' 条' : '✓ 校验 ' + data.total + ' 条')
      + '，成功 ' + data.successful + ' 条；成功时间已自动记录', data.stopped ? '' : 'ok');
  } catch (e) {
    toast('校验失败：' + e.message, 'err');
  } finally {
    clearInterval(poll);
    state.validating = false;
    $('progress-banner').classList.add('hidden');
    renderCounts();
  }
}
$('btn-validate-all').addEventListener('click', () => runValidate('all'));
$('btn-validate-due').addEventListener('click', () => runValidate('due'));
$('btn-validate-selected').addEventListener('click', () => { if (!state.selected.size) return toast('请先勾选要校验的书源', 'err'); runValidate('selected'); });
$('btn-stop-validate').addEventListener('click', async () => {
  try {
    const data = await api('/api/library/validate/stop', {});
    toast(data.stopped ? '已请求停止：正在中断在途请求，已完成结果会保留' : (data.message || '当前没有进行中的校验'), 'ok');
  } catch (e) { toast('停止失败：' + e.message, 'err'); }
});
$('btn-refresh').addEventListener('click', async () => { try { await refreshLib(); toast('已刷新源库统计与表格', 'ok'); } catch (e) { toast('刷新失败：' + e.message, 'err'); } });

Object.assign(actions, {
  refreshLib, renderAll, renderHead, renderSidebar, renderCounts, setFilter, clearFilters, closePopover, openFilterPopover,
});
