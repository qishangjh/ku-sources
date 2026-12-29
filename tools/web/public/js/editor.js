/** 单条制作向导：视图导航、步骤 1 输入、步骤 2 表单/JSON 编辑、步骤 3 日志与证据 */
import { $, VIEW_TITLES, api, copyText, download, esc, fmt, toast } from './utils.js';
import { state } from './state.js';
import { actions } from './bridge.js';
import { EXAMPLE_SOURCE, FORM_SCHEMA, NON_VALIDATED_FIELDS } from './formSchema.js';
import { initVisual } from './visual.js';
import { initCandidates } from './candidates.js';

const candidateUI = initCandidates({
  getSource: () => { try { return currentSource(); } catch (_) { return state2.source; } },
  setSource: (s) => {
    state2.source = s;
    state2.collapsed.clear();
    renderFormFields();
    syncJsonFromForm();
  },
  refreshLib: () => actions.refreshLib?.(),
});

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
export function renderFormFields() {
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
      const nonValidated = NON_VALIDATED_FIELDS.has(k);
      const badge = f.req ? '<span class="req">*</span>' : f.adv ? '<span class="adv">建议</span>'
        : nonValidated ? '<span class="adv save-only" title="仅保存到书源 JSON，不参与本地校验引擎求值">仅保存</span>' : '';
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
      const hint = f.hint || (nonValidated ? '仅保存于书源 JSON；本地校验引擎不读取该字段，改动不会改变校验结果' : '');
      return '<div class="form-field ' + (f.full || f.type === 'area' ? 'full' : '') + '">' + lab + control + (hint ? '<div class="fhint">' + esc(hint) + '</div>' : '') + '</div>';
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
      if (!$('s2-visual-pane').classList.contains('hidden')) visual.render();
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
export function syncJsonFromForm() {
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

export function showView(v, { updateHash = true } = {}) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
  $('crumb-title').textContent = (v === 'step2' && state.editingId) ? ('编辑书源 #' + state.editingId) : VIEW_TITLES[v];
  if (updateHash && location.hash !== '#' + v) history.pushState({ view: v }, '', '#' + v);
  actions.closePopover();
  actions.closeSidebar?.();
  window.scrollTo({ top: 0 });
  const sc = document.querySelector('.content');
  if (sc) sc.scrollTop = 0;
  if (v === 'debug') actions.refreshDebugOptions?.();
}
document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.view === 'step1') state.editingId = null;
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
    state.editingId = null;
    state2.source = data.source;
    state2.collapsed.clear();
    state.extractNotes = data.notes || [];
    $('s2-title').textContent = '单条制作 · 预览与修改';
    $('s2-desc').textContent = '检查草稿字段与规则，表单或 JSON 两种编辑方式实时同步。';
    $('s2-callout-text').textContent = state.extractNotes.length
      ? '提取说明：' + state.extractNotes.join('；') + '。已按 BookSource 契约展开全部 8 个分区、86 个字段；修改规则会使成功时间失效。'
      : '已按 BookSource 契约展开全部 8 个分区、86 个字段；修改规则会使成功时间失效。';
    renderFormFields();
    syncJsonFromForm();
    if (data.s0 && data.s0.length) toast('S0 字段提示：' + data.s0.join('；'), 'err');
    showView('step2');
    candidateUI.loadCandidates(data, payload.url);
    actions.loadSimilar(data.source, 0).catch(() => {});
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
    const payload = { source, extractNotes: state.extractNotes, scope: $('s3-scope-rules').checked ? 'rules_only' : 'full', goal: $('s3-goal').value.trim(), scriptProbe: $('lib-script-probe')?.checked === true };
    if (state.editingId) payload.libraryId = state.editingId;
    const data = await api('/api/validate', payload);
    state.step3 = { source, result: data.result, logMd: data.logMd, prompt: data.prompt };
    renderStep3();
    if (data.library) {
      await actions.refreshLib();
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
    if (state.editingId) data = await api('/api/library/update', { id: state.editingId, source });
    else {
      data = await api('/api/library/import', { mode: 'source', source });
      state.editingId = data.item.id;
    }
    const savedId = data.item ? data.item.id : state.editingId;
    await actions.refreshLib();
    showView('step2');
    $('s2-title').textContent = '编辑书源 · #' + savedId + ' ' + (source.bookSourceName || '');
    $('crumb-title').textContent = '编辑书源 #' + savedId;
    $('s2-callout-text').innerHTML = '已保存到源库 <strong>#' + savedId + '</strong> ' + esc(source.bookSourceName || '')
      + (data.rules_changed === false ? '（规则未变化，成功时间保留）' : '（规则已变更，成功时间已失效，请重新校验）')
      + '；可继续修改或点右上角「一键提交校验」。';
    toast('✓ 已保存到源库 #' + savedId, 'ok');
    actions.loadSimilar(source, savedId).catch(() => {});
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
  finally { $('s2-save').disabled = false; }
});
$('s3-revalidate').addEventListener('click', submitValidate);
$('s3-export').addEventListener('click', () => {
  if (!state.step3.source) return toast('请先完成校验', 'err');
  download('source.json', JSON.stringify(state.step3.source, null, 2) + '\n');
  toast('已导出单条书源 JSON', 'ok');
});

function renderStep3() {
  const r = state.step3.result;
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
  $('s3-log').textContent = state.step3.logMd || '暂无日志';
  $('s3-prompt').value = state.step3.prompt || '';
}
$('s3-copy-log').addEventListener('click', () => copyText(state.step3.logMd || '', '已复制脱敏日志'));
$('s3-download-log').addEventListener('click', () => { download('log.md', state.step3.logMd || ''); toast('已下载 log.md', 'ok'); });
$('s3-copy-prompt').addEventListener('click', () => copyText($('s3-prompt').value, '已复制 AI 求助 prompt'));
$('s3-select-prompt').addEventListener('click', () => { $('s3-prompt').focus(); $('s3-prompt').select(); });
$('s3-download-prompt').addEventListener('click', () => { download('prompt.md', $('s3-prompt').value); toast('已下载 prompt.md', 'ok'); });
async function refreshPrompt() {
  if (!state.step3.source || !state.step3.result) return;
  try {
    const data = await api('/api/prompt', { source: state.step3.source, result: state.step3.result, extractNotes: state.extractNotes,
      scope: $('s3-scope-rules').checked ? 'rules_only' : 'full', goal: $('s3-goal').value.trim(), includeKnowledge: true });
    state.step3.prompt = data.prompt;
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

$('s2-filter').addEventListener('input', (e) => { state2.filter = e.target.value; renderFormFields(); });
$('s2-expand-all').addEventListener('click', () => { state2.collapsed.clear(); renderFormFields(); });
$('s2-collapse-all').addEventListener('click', () => { FORM_SCHEMA.forEach((s) => state2.collapsed.add(s.id)); renderFormFields(); });
const visual = initVisual(() => state2.source, (s) => {
  state2.source = s;
  state2.collapsed.clear();
  renderFormFields();
  syncJsonFromForm();
});
document.querySelectorAll('#s2-tabs button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#s2-tabs button').forEach((v) => v.classList.toggle('active', v === b));
  const tab = b.dataset.tab;
  $('s2-form-pane').classList.toggle('hidden', tab !== 'form');
  $('s2-visual-pane').classList.toggle('hidden', tab !== 'visual');
  $('s2-json-pane').classList.toggle('hidden', tab !== 'json');
  if (tab === 'visual') visual.render();
  else syncJsonFromForm();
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

// 点击源库行 / 查重项 → 进入编辑书源界面（step2 完整 86 字段编辑器）
export async function openEditor(id, sourceOverride = null) {
  try {
    const data = await api('/api/library/' + id);
    const item = sourceOverride ? { ...data.item, source: sourceOverride } : data.item;
    if (!item || !item.source) return toast('该记录缺少书源内容，无法编辑', 'err');
    candidateUI.hide();
    state.editingId = item.id;
    state2.source = JSON.parse(JSON.stringify(item.source));
    state2.collapsed.clear();
    state.extractNotes = [];
    actions.closeModals();
    renderFormFields();
    syncJsonFromForm();
    showView('step2');
    $('s2-title').textContent = (sourceOverride ? '修复候选 · #' : '编辑书源 · #') + item.id + ' ' + (item.name || '');
    $('s2-desc').textContent = sourceOverride
      ? '这是重新抓取网页生成的修复候选，尚未写库；可继续微调后点右上角「保存到源库」或「一键提交校验」。'
      : '直接修改源库中已有书源的规则；点右上角「保存到源库」或「一键提交校验」写回源库（规则变更会使成功时间失效）。';
    $('s2-callout-text').innerHTML = '正在编辑源库 <strong>#' + item.id + '</strong> ' + esc(item.name) + '（' + esc(item.url) + '）'
      + ' · ' + (item.successful ? '已校验成功' : esc(item.error_label || '未校验'))
      + (item.group_name ? ' · 分组：' + esc(item.group_name) : '')
      + '；改完点右上角提交，提交按钮已固定在页面最上方。';
    actions.loadSimilar(item.source, item.id).catch(() => {});
  } catch (e) { toast('打开编辑失败：' + e.message, 'err'); }
}
export function resetEditor() {
  candidateUI.hide();
  state.editingId = null;
  state2.source = JSON.parse(JSON.stringify(EXAMPLE_SOURCE));
  state2.collapsed.clear();
  state.extractNotes = [];
  renderFormFields();
  syncJsonFromForm();
  $('s2-title').textContent = '单条制作 · 预览与修改';
  $('s2-desc').textContent = '检查草稿字段与规则，表单或 JSON 两种编辑方式实时同步。';
  $('s2-callout-text').textContent = '已按 BookSource 契约展开全部 8 个分区、86 个字段；未填项留空，可直接补全。修改规则会使该源的「成功时间」失效。';
  actions.hideSimilar();
}

actions.getEditorSource = () => state2.source;
Object.assign(actions, { openEditor, resetEditor, showView, renderFormFields, syncJsonFromForm, renderVisual: visual.render });
