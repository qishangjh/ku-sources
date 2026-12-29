/** M2 · 多候选纵向对比编辑：卡片、拖拽排序、删除、单条重提、字段 diff、字段复制自动校验、草稿 */
import { $, api, esc, toast } from './utils.js';
import { state } from './state.js';
import { FORM_SCHEMA } from './formSchema.js';

const STAGE_ZH = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
const DIFF_KEYS = FORM_SCHEMA.flatMap((s) => s.fields.map((f) => (s.key ? s.key + '.' + f.k : f.k)))
  .filter((k) => !['ruleReview.content', 'header', 'loginUrl', 'loginUi', 'loginJs', 'loginCheckJs', 'jsLib'].includes(k));
const CARD_FIELD_KEYS = [
  'bookSourceName', 'bookSourceUrl', 'searchUrl', 'exploreUrl',
  'ruleSearch.bookList', 'ruleSearch.name', 'ruleSearch.bookUrl',
  'ruleBookInfo.name', 'ruleBookInfo.tocUrl',
  'ruleToc.chapterList', 'ruleToc.chapterUrl', 'ruleContent.content',
];

function getField(source, key) {
  const parts = key.split('.');
  let v = source;
  for (const p of parts) { if (v == null) return ''; v = v[p]; }
  if (v === undefined || v === null) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
function setField(source, key, value) {
  const parts = key.split('.');
  let o = source;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = value;
}
const cs = () => state.candidateState;
const byId = (id) => cs().candidates.find((c) => c.id === id);
const ordered = () => cs().order.map(byId).filter(Boolean);

export function initCandidates({ getSource, setSource, refreshLib } = {}) {
  const cardBox = $('s2-candidates');
  const card = $('s2-candidates-card');

  function renderCheck(c) {
    const chk = c.check || {};
    const stages = chk.stages || [];
    const status = (chk.disposition || '—') + ' / ' + (chk.verdict || '—');
    const ok = chk.disposition === 'ENABLE';
    return '<div class="cand-summary">' +
      '<span class="tag ' + (ok ? 'ok' : 'warn') + '">' + esc(status) + '</span>' +
      '<span class="tag' + (chk.all_four_pass ? ' ok' : '') + '">all_four_pass=' + Boolean(chk.all_four_pass) + '</span>' +
      stages.map((s) => '<span class="cand-stage ' + esc(s.status) + '" title="' + esc(s.reason || s.error_kind || '') + '">'
        + esc(STAGE_ZH[s.stage] || s.stage) + ' ' + (s.status === 'passed' ? '✓' : s.status === 'failed' ? '✗' : '·') + '</span>').join('') +
      '<span>请求 ' + (chk.request_count || 0) + ' · 耗时 ' + (chk.duration_ms || 0) + 'ms</span>' +
      (c.budget_exceeded ? '<span class="tag warn">超预算·不完整</span>' : '') +
      '</div>';
  }

  function renderCard(c) {
    const recommended = cs().recommendedIds.includes(c.id);
    const active = cs().editingId === c.id;
    const collapsed = cs().collapsed.has(c.id);
    const canDbDelete = ['A', 'B'].includes(c.origin) && c.library_id && !c.protected;
    const dbDeleteBtn = ['A', 'B'].includes(c.origin)
      ? (canDbDelete
        ? '<button class="btn sm ghost" data-act="db-delete" data-id="' + esc(c.id) + '">从数据库删除</button>'
        : '<button class="btn sm ghost" disabled title="受保护的已校验成功源，不可从本入口删除">库删除(受保护)</button>')
      : '';
    return '<div class="cand-card' + (recommended ? ' recommended' : '') + (active ? ' active' : '') + '" draggable="true" data-id="' + esc(c.id) + '">' +
      '<div class="cand-card-head" data-toggle-cand="' + esc(c.id) + '">' +
        '<div class="cand-title"><span class="cand-origin origin-' + esc(c.origin) + '">' + esc(c.origin_label || c.origin) + '</span>' +
          (recommended ? '<span class="cand-tag">推荐</span>' : '') +
          '<span class="cand-name">' + esc(c.name || (c.source && c.source.bookSourceName) || c.id) + '</span>' +
          (c.library_id ? '<span class="hint">#' + c.library_id + '</span>' : '') +
        '</div>' +
        '<span class="hint">' + (collapsed ? '▸ 展开' : '▾ 收起') + '</span>' +
      '</div>' +
      renderCheck(c) +
      '<div class="cand-actions">' +
        '<button class="btn sm" data-act="select" data-id="' + esc(c.id) + '">设为当前编辑</button>' +
        '<button class="btn sm ghost" data-act="check" data-id="' + esc(c.id) + '">查看校验</button>' +
        '<button class="btn sm ghost" data-act="diff" data-id="' + esc(c.id) + '">展开字段对比</button>' +
        '<button class="btn sm ghost" data-act="retry" data-id="' + esc(c.id) + '">重新提取</button>' +
        '<button class="btn sm ghost" data-act="remove" data-id="' + esc(c.id) + '">从对比列表删除</button>' +
        dbDeleteBtn +
      '</div>' +
      (collapsed ? '' :
        '<div class="cand-body">' +
          (c.notes && c.notes.length ? '<div class="hint" style="margin-bottom:6px">' + esc(c.notes.join('；')) + '</div>' : '') +
          '<div class="cand-fields">' + CARD_FIELD_KEYS.map((k) =>
            '<div class="cand-field"><label>' + esc(k) +
              '<button class="btn sm ghost" style="padding:0 4px;font-size:10px" data-act="copy-field" data-id="' + esc(c.id) + '" data-key="' + esc(k) + '" title="采用此候选的字段值并自动重新校验">采用此值</button>' +
            '</label><input type="text" data-edit-cand="' + esc(c.id) + '" data-key="' + esc(k) + '" value="' + esc(getField(c.source || {}, k)) + '"></div>'
          ).join('') + '</div>' +
          '<div class="cand-check hidden" id="cand-check-' + esc(c.id) + '">' +
            '<strong>五列校验摘要</strong>' +
            '<ul>' + (c.check ? (c.check.stages || []).map((s) =>
              '<li>' + esc(STAGE_ZH[s.stage] || s.stage) + '：' + esc(s.status) + (s.error_kind ? '（' + esc(s.error_kind) + '）' : '') +
              (s.reason ? ' · ' + esc(s.reason) : '') + '</li>').join('') : '<li>尚未校验</li>') + '</ul>' +
            (c.check && c.check.failed_reasons && c.check.failed_reasons.length
              ? '<div class="hint">失败原因：' + esc(c.check.failed_reasons.join('；')) + '</div>' : '') +
          '</div>' +
        '</div>') +
      '</div>';
  }

  function renderDiff() {
    const panel = $('s2-cand-diff-panel');
    if (!cs().diffOpen) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const list = ordered();
    const diffKeys = DIFF_KEYS.filter((k) => new Set(list.map((c) => getField(c.source || {}, k))).size > 1);
    if (!diffKeys.length) { panel.innerHTML = '<div class="hint">当前候选在契约字段上无差异</div>'; return; }
    panel.innerHTML = '<div class="cand-diff"><strong style="font-size:12px">字段差异视图（' + diffKeys.length + ' 个不同字段）</strong>' +
      '<table><thead><tr><th>字段</th>' + list.map((c) => '<th>' + esc(c.id + ' ' + (c.origin_label || '')) + '</th>').join('') + '</tr></thead><tbody>' +
      diffKeys.map((k) => '<tr><td><code>' + esc(k) + '</code></td>' + list.map((c) =>
        '<td class="diff"><code>' + esc(getField(c.source || {}, k).slice(0, 160)) + '</code> ' +
        '<button class="btn sm ghost" style="padding:0 4px;font-size:10px" data-act="copy-field" data-id="' + esc(c.id) + '" data-key="' + esc(k) + '">采用</button></td>'
      ).join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }

  function render() {
    const list = ordered();
    $('s2-candidates-card').classList.toggle('hidden', list.length === 0);
    $('s2-cand-count').textContent = String(list.length);
    $('s2-cand-reason').textContent = cs().selectedReason || '';
    cardBox.innerHTML = list.length
      ? '<div class="cand-list">' + list.map(renderCard).join('') + '</div>'
      : '<div class="empty-state">当前无候选书源</div>';
    renderDiff();
    bindEvents();
  }

  function removeFromList(id) {
    cs().candidates = cs().candidates.filter((c) => c.id !== id);
    cs().order = cs().order.filter((x) => x !== id);
    if (cs().editingId === id) cs().editingId = null;
    if (cs().selectedId === id) cs().selectedId = (cs().order[0] || null);
    render();
  }

  async function retryCandidate(id) {
    const c = byId(id);
    if (!c) return;
    const btn = cardBox.querySelector('[data-act="retry"][data-id="' + CSS.escape(id) + '"]');
    if (btn) btn.disabled = true;
    try {
      const payload = { candidate_id: id, origin: c.origin, url: cs().url, timeoutMs: 10000 };
      if (id === cs().editingId) payload.source = getSource && getSource();
      if (c.library_id) payload.library_id = c.library_id;
      const data = await api('/api/extract/retry', payload);
      const idx = cs().candidates.findIndex((x) => x.id === id);
      if (idx >= 0) cs().candidates[idx] = data.candidate;
      render();
      toast('✓ 已重新提取并校验 ' + id, 'ok');
    } catch (e) { toast('重新提取失败：' + e.message, 'err'); }
    finally { if (btn) btn.disabled = false; }
  }

  async function applyField(id, key) {
    const c = byId(id);
    if (!c || !c.source) return;
    const value = getField(c.source, key);
    if (value === '') return toast('该候选此字段为空', 'err');
    const target = getSource && getSource();
    if (!target) return toast('主编辑区暂无书源', 'err');
    setField(target, key, value);
    setSource && setSource(target);
    try {
      const data = await api('/api/extract/retry', { candidate_id: 'EDITED', origin: 'EDITED', source: target, timeoutMs: 10000 });
      toast('✓ 已采用 ' + id + ' 的 ' + key + '，自动重校验：' + (data.candidate.check.disposition || 'unknown')
        + ' / ' + (data.candidate.check.all_four_pass ? '五列全通' : '未全通'), 'ok');
    } catch (e) { toast('字段已复制，但自动重校验失败：' + e.message, 'err'); }
  }

  async function deleteFromDb(id) {
    const c = byId(id);
    if (!c || !c.library_id || c.protected) return;
    const msg = '确定从本机源库删除书源 #' + c.library_id + '「' + (c.name || '') + '」（' + (c.url || '') + '）？\n\n'
      + '仅删除该条库记录，不影响其他候选，也不会改动 sources/*.json。此操作不可撤销。';
    if (!window.confirm(msg)) return;
    try {
      const data = await api('/api/library/delete', { ids: [c.library_id] });
      if (data.protected_ids && data.protected_ids.length) return toast('该源受成功基线保护，未能删除', 'err');
      removeFromList(id);
      if (refreshLib) await refreshLib();
      toast('✓ 已从源库删除 #' + c.library_id, 'ok');
    } catch (e) { toast('删除失败：' + e.message, 'err'); }
  }

  async function saveDrafts() {
    const list = cs().candidates;
    if (!list.length) return toast('当前无候选可保存', 'err');
    try {
      const data = await api('/api/candidate-drafts', {
        action: 'save', url: cs().url, selected: cs().selectedId, candidates: list,
      });
      toast('✓ 已将 ' + data.count + ' 条候选另存为草稿（不写入主导入文件）', 'ok');
    } catch (e) { toast('另存草稿失败：' + e.message, 'err'); }
  }

  async function showDrafts() {
    const box = $('s2-cand-drafts');
    box.classList.toggle('hidden');
    if (box.classList.contains('hidden')) return;
    try {
      const data = await api('/api/candidate-drafts', { action: 'list' });
      box.innerHTML = data.drafts.length
        ? data.drafts.map((d) => '<div class="cand-draft-row"><strong>' + esc(d.id) + '</strong>'
          + '<span class="hint">' + esc(d.url || '未记录网址') + ' · ' + d.count + ' 条候选 · ' + esc(new Date(d.at).toLocaleString()) + '</span>'
          + '<button class="btn sm" data-draft-load="' + esc(d.id) + '">载入</button>'
          + '<button class="btn sm ghost" data-draft-del="' + esc(d.id) + '">删除</button></div>').join('')
        : '<div class="hint">暂无已保存的多候选草稿</div>';
    } catch (e) { box.innerHTML = '<div class="hint">读取草稿失败：' + esc(e.message) + '</div>'; }
  }

  function bindEvents() {
    cardBox.querySelectorAll('[data-toggle-cand]').forEach((h) => h.addEventListener('click', (e) => {
      if (e.target.closest('[data-act]')) return;
      const id = h.dataset.toggleCand;
      if (cs().collapsed.has(id)) cs().collapsed.delete(id); else cs().collapsed.add(id);
      render();
    }));
    cardBox.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = b.dataset.id, act = b.dataset.act;
      if (act === 'select') {
        const c = byId(id);
        if (!c) return;
        cs().editingId = id;
        setSource && setSource(JSON.parse(JSON.stringify(c.source)));
        render();
        toast('已将 ' + id + ' 载入主编辑区', 'ok');
      } else if (act === 'check') {
        const el = $('cand-check-' + CSS.escape(id));
        if (el) el.classList.toggle('hidden');
      } else if (act === 'diff') {
        cs().diffOpen = true;
        renderDiff();
        $('s2-cand-diff-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else if (act === 'retry') await retryCandidate(id);
      else if (act === 'remove') removeFromList(id);
      else if (act === 'db-delete') await deleteFromDb(id);
      else if (act === 'copy-field') await applyField(id, b.dataset.key);
    }));
    cardBox.querySelectorAll('[data-edit-cand]').forEach((inp) => inp.addEventListener('input', () => {
      const c = byId(inp.dataset.editCand);
      if (!c || !c.source) return;
      const parts = inp.dataset.key.split('.');
      let o = c.source;
      for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]] = o[parts[i]] || {};
      o[parts[parts.length - 1]] = inp.value;
    }));
    // 拖拽排序：仅影响本次展示顺序，不持久化
    const cards = cardBox.querySelectorAll('.cand-card');
    cards.forEach((el) => {
      el.addEventListener('dragstart', (e) => {
        cs().dragId = el.dataset.id;
        el.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', el.dataset.id); } catch (_) {}
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('dragging','drag-over');
        cardBox.querySelectorAll('.cand-card').forEach((x) => x.classList.remove('drag-over'));
        cs().dragId = null;
      });
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('drag-over');
        const from = cs().dragId || e.dataTransfer.getData('text/plain');
        const to = el.dataset.id;
        if (!from || from === to) return;
        const order = cs().order.filter((x) => x !== from);
        order.splice(order.indexOf(to), 0, from);
        cs().order = order;
        render();
      });
    });
  }

  $('s2-cand-diff').addEventListener('click', () => { cs().diffOpen = !cs().diffOpen; renderDiff(); });
  $('s2-cand-save-draft').addEventListener('click', saveDrafts);
  $('s2-cand-load-draft').addEventListener('click', showDrafts);
  $('s2-cand-collapse').addEventListener('click', () => {
    const allCollapsed = cs().candidates.every((c) => cs().collapsed.has(c.id));
    cs().collapsed = new Set(allCollapsed ? [] : cs().candidates.map((c) => c.id));
    render();
  });
  $('s2-cand-drafts').addEventListener('click', async (e) => {
    const load = e.target.closest('[data-draft-load]');
    const del = e.target.closest('[data-draft-del]');
    if (load) {
      try {
        const data = await api('/api/candidate-drafts', { action: 'load', draft_id: load.dataset.draftLoad });
        const d = data.draft;
        cs().candidates = d.candidates || [];
        cs().order = cs().candidates.map((c) => c.id);
        cs().selectedId = d.selected || cs().order[0] || null;
        cs().editingId = null;
        cs().url = d.url || cs().url;
        $('s2-cand-drafts').classList.add('hidden');
        render();
        toast('✓ 已载入草稿（' + cs().candidates.length + ' 条候选）', 'ok');
      } catch (err) { toast('载入草稿失败：' + err.message, 'err'); }
    } else if (del) {
      await api('/api/candidate-drafts', { action: 'delete', draft_id: del.dataset.draftDel });
      showDrafts();
    }
  });

  function loadCandidates(data, url = '') {
    cs().candidates = Array.isArray(data.candidates) ? data.candidates : [];
    cs().order = cs().candidates.map((c) => c.id);
    cs().selectedId = data.selected || cs().order[0] || null;
    cs().recommendedIds = Array.isArray(data.recommended_ids) ? data.recommended_ids : [];
    cs().selectedReason = data.selected_reason || '';
    cs().collapsed = new Set();
    cs().editingId = cs().selectedId;
    cs().url = url;
    cs().diffOpen = false;
    $('s2-cand-diff-panel').classList.add('hidden');
    $('s2-cand-drafts').classList.add('hidden');
    render();
  }
  function hide() { card.classList.add('hidden'); cs().candidates = []; cs().order = []; render(); }

  return { loadCandidates, hide, render };
}
