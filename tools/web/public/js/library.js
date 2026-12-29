/** 源库主视图：表格、侧栏筛选、排序、列宽、批量校验与导出 */
import { COLS, FILTERS, ICONS, $, api, download, esc, fmt, fmtShort, freshnessOf, isDue, splitTags, toast } from './utils.js';
import { state, resetWidths, saveWidths } from './state.js';
import { actions } from './bridge.js';

actions.getDebugSources = () => state.items;

export async function refreshLib() {
  const data = await api('/api/library?days=' + activeDays() + '&sort=' + encodeURIComponent(state.sortMode));
  state.items = data.items || [];
  state.stats = data.stats || state.stats;
  if (data.groups) state.groupStats = data.groups;
  const valid = new Set(state.items.map((x) => x.id));
  [...state.selected].forEach((id) => { if (!valid.has(id)) state.selected.delete(id); });
  actions.renderAll();
  actions.refreshDebugOptions?.();
}

function activeDays() { return state.filters.status.startsWith('due') ? Number(state.filters.status.slice(3)) : state.days; }
function matchCol(item, col, key) {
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
      inner = '<div class="th-inner"><span class="th-label">' + esc(c.label.replace('（可改）', '')) + '</span><button class="filter-btn ' + (active ? 'active' : '') + '" data-filter-col="' + c.filter + '" title="按' + esc(c.label) + '筛选" aria-label="按' + esc(c.label.replace('（可改）', '')) + '筛选">' + ICONS.filter + '</button></div>'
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
  const pageSize = state.pageSize || 50;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  if (state.page > pages) state.page = pages;
  const start = (state.page - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  if (!rows.length) {
    $('lib-tbody').innerHTML = '<tr><td colspan="' + COLS.length + '"><div class="empty-state"><div class="empty-ico">' + ICONS.empty + '</div><div style="font-weight:600;color:var(--ink-2)">当前筛选下没有书源</div><div class="hint" style="margin-top:4px">可切换左侧分组 / 快捷视图，或清空筛选查看全部</div><button class="btn sm" style="margin-top:12px" id="empty-clear">清除筛选</button></div></td></tr>';
    $('empty-clear').addEventListener('click', () => clearFilters());
    return;
  }
  $('lib-tbody').innerHTML = pageRows.map((r, i) => {
    const diag = Boolean(r.successful && r.diagnostic);
    const errCls = diag ? 'warn' : (r.successful ? '' : (r.disposition === 'QUARANTINE' ? 'danger' : r.disposition === 'REVIEW' ? 'warn' : ''));
    const errText = diag ? '复测：' + esc(r.diagnostic.error_label || '未通过') : (r.successful ? '—' : esc(r.error_label || '—'));
    const freshness = freshnessOf(r, 3);
    const freshTag = freshness === 'rules_changed'
      ? '<div class="fresh-tag warn" title="规则已变更，需重新校验">规则已变更</div>'
      : freshness === 'overdue'
        ? '<div class="fresh-tag warn" title="超过 3 天未成功校验，或从未成功">校验过期</div>'
        : '';
    return '<tr class="' + (state.selected.has(r.id) ? 'selected' : '') + '" data-id="' + r.id + '">' +
      '<td data-label="" style="text-align:center"><input type="checkbox" class="row-check" value="' + r.id + '" aria-label="选中书源 #' + r.id + '" ' + (state.selected.has(r.id) ? 'checked' : '') + '></td>' +
      '<td data-label=""><div class="order-cell"><span class="drag-handle" title="按住拖动调整顺序（导出顺序同步）">⋮⋮</span>' +
        '<button class="order-btn" data-dir="-1" title="上移一位" aria-label="上移书源 #' + r.id + '"' + (start + i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button class="order-btn" data-dir="1" title="下移一位" aria-label="下移书源 #' + r.id + '"' + (start + i === rows.length - 1 ? ' disabled' : '') + '>↓</button></div></td>' +
      '<td class="id-cell" data-label="ID">' + r.id + '</td>' +
      '<td data-label="名称"><div class="cell-ellipsis name-cell" title="' + esc(r.name) + '">' + esc(r.name) + '</div></td>' +
      '<td data-label="分组"><input class="group-input" data-id="' + r.id + '" list="group-datalist" value="' + esc(r.group_name || '') + '" placeholder="填写分组" title="可输入或从已有分组选择，Enter 保存，不影响成功时间" aria-label="书源 #' + r.id + ' 分组"></td>' +
      '<td data-label="类型"><span class="tag">' + esc(r.type_label) + '</span></td>' +
      '<td data-label="失败类型"><span class="tag ' + errCls + '" title="' + esc(r.error_label || '') + '">' + errText + '</span></td>' +
      '<td data-label="站点地址"><div class="url-main" title="' + esc(r.url) + '">' + esc(r.url) + '</div><div class="url-sub">' + esc(r.origin) + (r.template ? ' · ' + esc(r.template) : '') + '</div></td>' +
      '<td class="time-cell ' + (r.last_checked_at ? '' : 'empty') + '" data-label="最近校验" title="' + esc(fmt(r.last_checked_at)) + '">' + fmtShort(r.last_checked_at) + freshTag + '</td>' +
      '<td data-label="成功时间">' + (r.last_validated_at
        ? '<span class="success-time ' + (diag ? 'warn' : '') + '" title="' + esc(fmt(r.last_validated_at) + ' · ' + (r.success_label || '成功基线')) + '">' + (diag ? '' : ICONS.check) + fmtShort(r.last_validated_at) + (diag ? ' ⚠' : '') + '</span>'
        : '<span class="time-cell empty" title="最后成功校验时间为空">— 未成功</span>') + '</td>' +
      '<td data-label="操作"><button class="link-btn edit-btn" data-id="' + r.id + '">编辑</button><button class="link-btn detail-btn" data-id="' + r.id + '">详情</button><button class="link-btn repair-btn" data-id="' + r.id + '" title="重新抓取网页并尝试修复规则">修复</button><button class="link-btn recheck-btn" data-id="' + r.id + '" title="单条重新校验">刷新</button></td>' +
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
  const ok = (state.stats.successful ?? state.items.filter((x) => x.successful === true).length)
    - (state.stats.successful_diagnostic ?? state.items.filter((x) => x.successful && x.diagnostic).length);
  const confirmed = state.stats.successful_local ?? state.items.filter((x) => x.success_basis === 'local_four_pass').length;
  const audit = state.items.filter((x) => splitTags(x.group_name).some((t) => t.startsWith('审核:'))).length;
  const diagnostic = state.stats.successful_diagnostic ?? state.items.filter((x) => x.successful && x.diagnostic).length;
  const quick = [
    { col: 'status', key: 'all', label: '全部书源', count: total, dot: '' },
    { col: 'status', key: 'success', label: '成功基线（无异常）', count: ok, dot: 'ok' },
    { col: 'status', key: 'confirmed', label: '本地实测通过', count: confirmed, dot: 'ok' },
    { col: 'status', key: 'diagnostic', label: '基线保护·复测异常', count: diagnostic, dot: 'warn' },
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
    state.page = 1;
    actions.renderAll();
    closePopover();
    if (col !== 'status' || key.startsWith('due')) refreshLib().catch((e) => toast('刷新统计失败：' + e.message, 'err'));
  }));
}
function renderStats() {
  const total = state.stats.total ?? state.items.length;
  const ok = (state.stats.successful ?? state.items.filter((x) => x.successful === true).length)
    - (state.stats.successful_diagnostic ?? state.items.filter((x) => x.successful && x.diagnostic).length);
  const d = activeDays();
  const due = d === 3 ? (state.stats.due_not_successful_within_days ?? state.items.filter((x) => isDue(x, d)).length)
    : state.items.filter((x) => isDue(x, d)).length;
  const last = state.stats.last_checked_at || state.items.reduce((m, x) => (x.last_checked_at && x.last_checked_at > m ? x.last_checked_at : m), '');
  $('st-total').textContent = total;
  $('st-success').textContent = ok;
  const loc = state.stats.successful_local ?? 0;
  const cli = state.stats.successful_client ?? 0;
  const diag = state.stats.successful_diagnostic ?? 0;
  const base = state.stats.successful_baseline ?? 0;
  $('st-success-foot').textContent = `本地实测 ${loc} · 客户端标签 ${cli} · 历史基线 ${base} · 复测异常 ${diag} 另计`;
  $('st-due-label').textContent = d + ' 天前未成功';
  $('st-due').textContent = due;
  $('st-due-foot').textContent = '对应统计 days=' + d;
  $('st-last').textContent = fmt(last).slice(0, 16);
  $('top-last-check').textContent = '最近校验 ' + fmt(last).slice(0, 16);
  $('nav-lib-count').textContent = total;
  if ($('s1-lib-count')) $('s1-lib-count').textContent = total;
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
export function renderAll() { renderHead(); renderBody(); renderSidebar(); renderStats(); renderCounts(); renderPager(); }
function renderPager() {
  const total = filtered().length;
  const pages = Math.max(1, Math.ceil(total / (state.pageSize || 50)));
  if (!$( 'page-info')) return;
  $('page-info').textContent = `第 ${state.page} / ${pages} 页 · 共 ${total} 条（每页 ${state.pageSize || 50}）`;
  $('page-prev').disabled = state.page <= 1;
  $('page-next').disabled = state.page >= pages;
  const ps = $('page-size');
  if (ps) ps.value = String(state.pageSize || 50);
}
$('page-size')?.addEventListener('change', (e) => {
  state.pageSize = Number(e.target.value) || 50;
  state.page = 1;
  actions.renderAll();
});
$('page-prev').addEventListener('click', () => { state.page = Math.max(1, state.page - 1); actions.renderAll(); });
$('page-next').addEventListener('click', () => {
  const pages = Math.max(1, Math.ceil(filtered().length / (state.pageSize || 50)));
  state.page = Math.min(pages, state.page + 1); actions.renderAll();
});

export async function setFilter(col, key) {
  state.filters[col] = key;
  state.page = 1;
  if (col === 'status' && key.startsWith('due')) state.days = Number(key.slice(3));
  actions.renderAll();
  closePopover();
  try { await refreshLib(); } catch (e) { toast('刷新统计失败：' + e.message, 'err'); }
}
export async function clearFilters() {
  state.filters = { status: 'all', group: 'all', type: 'all', auto: 'all', search: '' };
  state.page = 1;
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
  state.searchTimer = setTimeout(() => { state.filters.search = q; state.page = 1; actions.renderAll(); }, 180);
});
$('top-search-clear').addEventListener('click', () => {
  $('top-search').value = ''; $('top-search-clear').classList.add('hidden');
  state.filters.search = ''; state.page = 1; actions.renderAll();
});
$('lib-sort').addEventListener('change', (e) => {
  state.sortMode = e.target.value;
  state.page = 1;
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
    const diag = data.basis?.diagnostic_protected || 0;
    toast(diag
      ? `✓ 已导出 ${data.count} 条成功基线（含 ${diag} 条复测异常，受保护未禁用）`
      : `✓ 已导出 ${data.count} 条成功基线`, 'ok');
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
function syncRowActionButtons(activeBtn = null) {
  const busy = state.validating || rowBusy;
  document.querySelectorAll('.repair-btn').forEach((b) => {
    b.disabled = b === activeBtn && busy;
    if (b !== activeBtn) b.textContent = '修复';
  });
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

/** 单条修复：重抓网页 → 产出保守/重抓候选与 diff → 用户确认后才写库；未通过时可载入编辑器微调 */
let repairContext = null;
let repairTimer = null;
const REPAIR_PHASES = { start: '准备中', fetch: '重新抓取网页', candidates: '生成修复候选', validate: '校验候选规则', cancelling: '正在取消' };
function renderRepairProgress(p) {
  const sec = p.elapsed_ms ? (p.elapsed_ms / 1000).toFixed(1) + 's' : '0.0s';
  return `<div class="callout"><span><strong>${esc(REPAIR_PHASES[p.phase] || p.phase || '处理中')}</strong>：${esc(p.detail || '请稍候…')}（已用时 ${sec}）</span></div>
    <div class="progress-track"><div class="progress-fill" style="width:42%"></div></div>
    <p class="hint" style="margin-top:10px">重新抓取页面并校验候选通常需要 10–30 秒；随时可点「取消修复」中断在途请求。</p>`;
}
function renderRepairCandidate(c) {
  const label = esc(c.label || c.key);
  const status = c.ok ? '<span class="tag ok">校验通过</span>' : '<span class="tag warn">未通过</span>';
  const fail = c.error_label ? ' · 原因：' + esc(c.error_label) : (c.result?.error_kind ? ' · 原因：' + esc(c.result.error_kind) : '');
  const fields = (c.replaced || []).length
    ? (c.replaced || []).map((x) => '<code>' + esc(x.field) + '</code>').join('、')
    : '无规则变更';
  const diffs = (c.replaced || []).length
    ? '<div class="repair-diff">' + c.replaced.map((x) => `<div><strong>${esc(x.field)}</strong>（${esc(x.reason || '')}）<div class="ops-meta">旧：${esc(x.before || '（空）')}</div><div class="ops-meta">新：${esc(x.after || '（空）')}</div></div>`).join('') + '</div>'
    : '';
  const apply = c.ok ? `<button class="btn sm primary" data-repair-apply="${esc(c.key)}">确认写库</button>` : '';
  return `<div class="repair-cand">
    <div class="repair-cand-head"><strong>${label}</strong>${status}
      <span style="margin-left:auto;display:flex;gap:6px">${apply}<button class="link-btn" data-repair-key="${esc(c.key)}">载入到编辑器</button></span></div>
    <div class="ops-meta" style="margin:6px 0 0">替换：${fields}${fail}</div>${diffs}
  </div>`;
}
function renderRepairBody(d) {
  const parts = [`<div class="callout ${d.ok ? '' : 'warn'}"><span>${esc(d.message || '')}</span></div>`];
  parts.push(`<div class="ops-meta">站点可达：${d.site_reachable === false ? '否' : '是'}`
    + (d.template ? ' · 命中模板：' + esc(d.template) : '') + '</div>');
  if (Array.isArray(d.candidates) && d.candidates.length) {
    parts.push('<div class="repair-cand-list">' + d.candidates.map(renderRepairCandidate).join('') + '</div>');
    parts.push('<p class="hint" style="margin:10px 0 0">默认只生成预览，不自动写库；确认 diff 后点「确认写库」，或载入编辑器手工微调。</p>');
  } else if (d.site_reachable === false) {
    parts.push('<p class="hint" style="margin:0">站点当前无法访问，无法自动修复；可稍后重试，或进入编辑器手工调整规则。</p>');
  }
  return parts.join('');
}
async function repairOne(id, btn) {
  if (state.validating || rowBusy) return toast('已有校验或修复任务进行中，请等待完成', 'err');
  rowBusy = true;
  syncRowActionButtons(btn);
  btn.textContent = '修复中…';
  $('repair-body').innerHTML = renderRepairProgress({ phase: 'start', detail: '准备修复…', elapsed_ms: 0 });
  $('repair-cancel').textContent = '取消修复';
  $('repair-modal').classList.add('open');
  const started = Date.now();
  repairTimer = setInterval(async () => {
    try {
      const st = await api('/api/library/repair/status');
      if (st.progress?.running) $('repair-body').innerHTML = renderRepairProgress({ ...st.progress, elapsed_ms: Date.now() - started });
    } catch (_) {}
  }, 500);
  try {
    // apply:false → 先预览候选与 diff，用户确认后才写库
    const d = await api('/api/library/repair', { id, apply: false });
    if (d.reason === 'NO_CHANGE') {
      actions.closeModals();
      return toast('站点可达且原规则已可用，无需写库（成功时间未变动）', 'ok');
    }
    if (d.ok && d.saved_to_library) {
      await refreshLib();
      actions.closeModals();
      return toast('✓ 已修复 #' + id + ' 并写库', 'ok');
    }
    repairContext = { id, candidates: Object.fromEntries((d.candidates || []).map((c) => [c.key, c.candidate])) };
    $('repair-body').innerHTML = renderRepairBody(d);
  } catch (e) {
    const busy = /进行中|BUSY|409/.test(e.message || '');
    actions.closeModals();
    toast(busy ? '已有校验/修复任务进行中，请等当前任务完成后再点修复' : '修复失败：' + e.message, 'err');
  } finally {
    clearInterval(repairTimer); repairTimer = null;
    rowBusy = false;
    $('repair-cancel').textContent = '关闭';
    syncRowActionButtons();
  }
}
$('repair-close').addEventListener('click', () => actions.closeModals());
$('repair-cancel').addEventListener('click', async () => {
  if (repairTimer) {
    try { await api('/api/library/repair/stop', {}); toast('已请求取消修复', 'ok'); } catch (_) {}
    return;
  }
  actions.closeModals();
});
$('repair-body').addEventListener('click', async (e) => {
  const applyBtn = e.target.closest('[data-repair-apply]');
  if (applyBtn && repairContext) {
    applyBtn.disabled = true;
    try {
      const r = await api('/api/library/repair/apply', { id: repairContext.id });
      await refreshLib();
      actions.closeModals();
      toast('✓ 已确认写库 #' + repairContext.id + '（' + (r.strategy === 'conservative' ? '保守修复' : '重抓替换') + '）', 'ok');
    } catch (err) { toast('写库失败：' + err.message, 'err'); applyBtn.disabled = false; }
    return;
  }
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
