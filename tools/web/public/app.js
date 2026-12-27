'use strict';
const $ = (id) => document.getElementById(id);
let state = { source: null, notes: [], result: null, logMd: '', prompt: '' };
let libState = { items: [], selected: new Set(), days: 3 };

function showStep(step) {
  for (let i = 1; i <= 4; i++) {
    $(`panel-${i}`).classList.toggle('hidden', i !== step);
    const btn = document.querySelector(`.step[data-step="${i}"]`);
    if (btn) btn.classList.toggle('active', i === step);
  }
  if (step === 4) refreshLib();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.querySelectorAll('.step').forEach((btn) => btn.addEventListener('click', () => {
  const s = Number(btn.dataset.step);
  if (s === 1 || s === 4 || (s === 2 && state.source) || (s === 3 && state.result)) showStep(s);
}));

function setStatus(id, text, kind = '') {
  const el = $(id);
  el.textContent = text;
  el.className = 'status' + (kind ? ' ' + kind : '');
}

async function api(path, body) {
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await resp.json();
  if (!resp.ok || (data.code !== undefined && data.code !== 0)) throw new Error(data.message || `HTTP ${resp.status}`);
  return data;
}

document.querySelectorAll('input[name="mode"]').forEach((radio) => radio.addEventListener('change', () => {
  const mode = radio.value;
  ['url', 'html', 'source'].forEach((m) => $(`input-${m}`).classList.toggle('hidden', m !== mode));
}));

$('source-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) return setStatus('status-1', '文件超过 2MB 上限', 'err');
  $('source-text').value = await file.text();
});

$('btn-extract').addEventListener('click', async () => {
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const payload = { mode };
  if (mode === 'url') payload.url = $('url').value.trim();
  else if (mode === 'html') payload.html = $('html').value.trim();
  else payload.source = $('source-text').value.trim();
  if (!payload[mode]) return setStatus('status-1', '请先填写输入内容', 'err');
  $('btn-extract').disabled = true;
  setStatus('status-1', '处理中…');
  try {
    const data = await api('/api/extract', payload);
    state.source = data.source;
    state.notes = data.notes || [];
    state.result = null;
    renderStep2();
    setStatus('status-1', '已完成，请检查草稿', 'ok');
    showStep(2);
  } catch (e) {
    setStatus('status-1', e.message, 'err');
  } finally { $('btn-extract').disabled = false; }
});

function renderStep2() {
  $('notes').innerHTML = state.notes.length
    ? '<strong>提取说明：</strong>' + state.notes.map((x) => escapeHtml(x)).join('；')
    : '<strong>书源草稿已就绪</strong>，可直接编辑或提交校验。';
  $('notes').classList.remove('hidden');
  const s0 = state.s0Errors || [];
  $('s0-errors').textContent = s0.length ? '契约字段错误：' + s0.join('；') : '';
  $('s0-errors').classList.toggle('hidden', !s0.length);
  const s = state.source;
  $('f-name').value = s.bookSourceName || '';
  $('f-url').value = s.bookSourceUrl || '';
  $('f-type').value = String(s.bookSourceType ?? 0);
  $('f-group').value = s.bookSourceGroup || '';
  $('f-searchUrl').value = s.searchUrl || '';
  $('f-bookList').value = (s.ruleSearch || {}).bookList || '';
  $('f-nameRule').value = (s.ruleSearch || {}).name || '';
  $('f-bookUrl').value = (s.ruleSearch || {}).bookUrl || '';
  $('f-chapterList').value = (s.ruleToc || {}).chapterList || '';
  $('f-content').value = (s.ruleContent || {}).content || '';
  $('json-editor').value = JSON.stringify(s, null, 2);
}

function syncFormToSource() {
  const s = state.source;
  s.bookSourceName = $('f-name').value.trim();
  s.bookSourceUrl = $('f-url').value.trim();
  s.bookSourceType = Number($('f-type').value);
  s.bookSourceGroup = $('f-group').value.trim();
  s.searchUrl = $('f-searchUrl').value.trim();
  s.ruleSearch = { ...(s.ruleSearch || {}), bookList: $('f-bookList').value.trim(), name: $('f-nameRule').value.trim(), bookUrl: $('f-bookUrl').value.trim() };
  s.ruleToc = { ...(s.ruleToc || {}), chapterList: $('f-chapterList').value.trim() };
  s.ruleContent = { ...(s.ruleContent || {}), content: $('f-content').value.trim() };
  $('json-editor').value = JSON.stringify(s, null, 2);
}

function syncJsonToSource() {
  state.source = JSON.parse($('json-editor').value);
  state.s0Errors = [];
  renderStep2();
}

function currentSource() {
  if (!$('editor-form').classList.contains('hidden')) syncFormToSource();
  else state.source = JSON.parse($('json-editor').value);
  return state.source;
}

$('tab-form').addEventListener('click', () => {
  try { syncJsonToSource(); } catch (e) { return setStatus('status-2', 'JSON 解析失败：' + e.message, 'err'); }
  $('editor-form').classList.remove('hidden'); $('editor-json').classList.add('hidden');
  $('tab-form').classList.add('active'); $('tab-json').classList.remove('active');
});
$('tab-json').addEventListener('click', () => {
  syncFormToSource();
  $('editor-form').classList.add('hidden'); $('editor-json').classList.remove('hidden');
  $('tab-json').classList.add('active'); $('tab-form').classList.remove('active');
});
$('btn-back-1').addEventListener('click', () => showStep(1));
$('btn-ai-json').addEventListener('click', () => {
  const text = window.prompt('粘贴 AI 返回的单条书源 JSON：');
  if (!text) return;
  try {
    const parsed = JSON.parse(text);
    state.source = Array.isArray(parsed) ? parsed[0] : parsed;
    state.notes = [];
    state.s0Errors = [];
    renderStep2();
    setStatus('status-2', '已载入 AI 返回书源，请提交校验', 'ok');
  } catch (e) { setStatus('status-2', 'JSON 解析失败：' + e.message, 'err'); }
});

$('btn-validate').addEventListener('click', async () => {
  let source;
  try { source = currentSource(); } catch (e) { return setStatus('status-2', 'JSON 解析失败：' + e.message, 'err'); }
  $('btn-validate').disabled = true;
  setStatus('status-2', '正在单条校验（含礼貌限频，可能需数秒）…');
  try {
    const data = await api('/api/validate', { source, extractNotes: state.notes });
    state.result = data.result;
    state.logMd = data.logMd;
    state.prompt = data.prompt;
    renderStep3();
    setStatus('status-2', '校验完成', 'ok');
    showStep(3);
  } catch (e) { setStatus('status-2', e.message, 'err'); }
  finally { $('btn-validate').disabled = false; }
});

const ZH = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function renderStep3() {
  const r = state.result;
  const card = $('verdict-card');
  card.className = 'verdict ' + (r.disposition || 'REVIEW');
  const groups = (r.kuyue_groups || []).join('、') || '无';
  card.innerHTML = `
    <div class="disposition">${escapeHtml(r.disposition)} · ${escapeHtml(r.verdict)}</div>
    <div>all_four_pass = <strong>${Boolean(r.all_four_pass)}</strong> ｜ 酷阅诊断分组：${escapeHtml(groups)}（仅诊断，不自动禁用）</div>
    <div class="hint">校验时间：${escapeHtml(r.checked_at)} ｜ 耗时：${escapeHtml(r.duration_ms)}ms ｜ ${escapeHtml(r.human_explanation || '软失败绝不自动禁用；脚本类规则请以客户端实测为准')}</div>`;
  const tbody = document.querySelector('#matrix tbody');
  tbody.innerHTML = ['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
    const c = (r.stage_matrix || {})[k] || {};
    return `<tr><td>${ZH[k]}</td><td>${escapeHtml(c.status || '-')}</td><td>${escapeHtml(c.error_kind || '-')}</td><td>${escapeHtml(c.latency_ms || 0)}</td><td>${escapeHtml(c.reason || '-')}</td></tr>`;
  }).join('');
  $('log-text').textContent = state.logMd;
  $('prompt-preview').value = state.prompt;
  $('status-evidence').textContent = '';
}

async function refreshPrompt() {
  if (!state.result) return;
  const scope = $('p-scope-rules').checked ? 'rules_only' : 'full';
  const goal = $('p-goal').value.trim();
  try {
    const data = await api('/api/prompt', { source: state.source, result: state.result, extractNotes: state.notes, scope, goal });
    state.prompt = data.prompt;
    $('prompt-preview').value = data.prompt;
    setStatus('status-prompt', '已刷新', 'ok');
  } catch (e) { setStatus('status-prompt', e.message, 'err'); }
}
$('p-scope-full').addEventListener('change', () => { if ($('p-scope-full').checked) $('p-scope-rules').checked = false; refreshPrompt(); });
$('p-scope-rules').addEventListener('change', () => { if ($('p-scope-rules').checked) $('p-scope-full').checked = false; refreshPrompt(); });
$('btn-refresh-prompt').addEventListener('click', refreshPrompt);

async function copyText(text, statusId) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(statusId, '✓ 已复制，可直接粘贴', 'ok');
  } catch (_) {
    setStatus(statusId, '复制权限受限，请使用「全选文本」或「下载 .md」', 'err');
  }
}
$('btn-copy-log').addEventListener('click', () => copyText(state.logMd, 'status-prompt'));
$('btn-copy-prompt').addEventListener('click', () => copyText(state.prompt, 'status-prompt'));
$('btn-select-prompt').addEventListener('click', () => { $('prompt-preview').focus(); $('prompt-preview').select(); });
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('btn-download-log').addEventListener('click', () => download('log.md', state.logMd));
$('btn-download-prompt').addEventListener('click', () => download('prompt.md', state.prompt));
$('btn-export').addEventListener('click', () => download((state.source.bookSourceName || 'source') + '.json', JSON.stringify(currentSource(), null, 2) + '\n'));
$('btn-back-2').addEventListener('click', () => showStep(2));
$('btn-revalidate').addEventListener('click', () => $('btn-validate').click());

$('btn-evidence').addEventListener('click', async () => {
  $('btn-evidence').disabled = true;
  setStatus('status-evidence', '登记中…');
  try {
    const data = await api('/api/evidence', {
      source: currentSource(),
      client: $('e-client').value.trim() || 'KUreader',
      result: $('e-result').value,
      notes: $('e-notes').value.trim(),
      evidence_ref: $('e-ref').value.trim(),
      confirmed_by: $('e-by').value.trim(),
    });
    setStatus('status-evidence', `✓ 已登记 ${data.data.identity_key}（${data.data.result}）；升级需运行 apply --confirm`, 'ok');
  } catch (e) { setStatus('status-evidence', e.message, 'err'); }
  finally { $('btn-evidence').disabled = false; }
});

// ===== 源库：只入库不导出，按需多选导出 / 批量校验 =====
function get(pathname) {
  return fetch(pathname).then(async (r) => {
    const data = await r.json();
    if (!r.ok || (data.code !== undefined && data.code !== 0)) throw new Error(data.message || `HTTP ${r.status}`);
    return data;
  });
}
function fmtTime(s) { return s ? String(s).replace('T', ' ').slice(0, 19) : '-'; }

async function refreshLib() {
  try {
    const data = await get('/api/library?days=' + libState.days);
    libState.items = data.items || [];
    const st = data.stats || {};
    $('lib-stats').innerHTML = `<strong>源库统计：</strong>共 ${st.total || 0} 条 ｜ 已校验成功 ${st.successful || 0} 条 ｜ ${st.days || libState.days} 天内未校验成功 ${st.due_not_successful_within_days || 0} 条 ｜ 最近校验 ${fmtTime(st.last_checked_at)} ｜ 数据库仅本机保存，不自动导出`;
    renderLibTable();
  } catch (e) { setStatus('lib-status', e.message, 'err'); }
}

function renderLibTable() {
  const validIds = new Set(libState.items.map((x) => x.id));
  libState.selected = new Set([...libState.selected].filter((id) => validIds.has(id)));
  const rows = libState.items.map((r) => {
    const badge = r.successful ? 'ENABLE ✓'
      : r.disposition === 'QUARANTINE' ? 'QUARANTINE'
        : r.disposition === 'stale' ? '规则已变更'
          : (r.disposition || '未校验');
    return `<tr>
      <td><input type="checkbox" class="lib-row-check" value="${r.id}" ${libState.selected.has(r.id) ? 'checked' : ''}></td>
      <td>${r.id}</td>
      <td>${escapeHtml(r.name)}</td>
      <td><input class="lib-group-input" data-id="${r.id}" value="${escapeHtml(r.group_name || '')}" placeholder="填写分组" style="width:130px"></td>
      <td>${escapeHtml(r.type_label)}</td>
      <td title="${escapeHtml(r.error_type || '')}">${escapeHtml(r.error_label || '—')}</td>
      <td>${escapeHtml(r.url)}<div class="hint">${escapeHtml(r.origin)}${r.template && r.template !== 'generic' ? ' · ' + escapeHtml(r.template) : ''}</div></td>
      <td>${escapeHtml(badge)}</td>
      <td>${fmtTime(r.last_checked_at)}</td>
      <td>${fmtTime(r.last_validated_at)}</td>
      <td><button data-detail="${r.id}">详情</button></td>
    </tr>`;
  }).join('');
  document.querySelector('#lib-table tbody').innerHTML = rows || '<tr><td colspan="11">源库为空，先在上方抓取或粘贴单条书源入库</td></tr>';
  document.querySelectorAll('.lib-row-check').forEach((box) => box.addEventListener('change', () => {
    const id = Number(box.value);
    if (box.checked) libState.selected.add(id); else libState.selected.delete(id);
  }));
  document.querySelectorAll('.lib-group-input').forEach((input) => input.addEventListener('change', async () => {
    const id = Number(input.dataset.id);
    try {
      const data = await api('/api/library/group', { id, group: input.value });
      setStatus('lib-status', `✓ 已保存 #${id} 分组「${data.item.group_name || '空'}」`, 'ok');
      await refreshLib();
    } catch (e) { setStatus('lib-status', e.message, 'err'); }
  }));
  document.querySelectorAll('[data-detail]').forEach((btn) => btn.addEventListener('click', () => showLibDetail(Number(btn.dataset.detail))));
  $('lib-check-all').checked = libState.items.length > 0 && libState.selected.size === libState.items.length;
}

async function showLibDetail(id) {
  try {
    const { item } = await get('/api/library/' + id);
    const text = item.log_md ? item.log_md + '\n\n--- 书源 JSON ---\n' + JSON.stringify(item.source, null, 2)
      : JSON.stringify(item.source, null, 2);
    $('lib-detail-text').textContent = text;
    $('lib-detail').classList.remove('hidden');
  } catch (e) { setStatus('lib-status', e.message, 'err'); }
}

document.querySelectorAll('input[name="lib-mode"]').forEach((radio) => radio.addEventListener('change', () => {
  const mode = radio.value;
  ['url', 'html', 'source'].forEach((m) => $(`lib-input-${m}`).classList.toggle('hidden', m !== mode));
}));

$('lib-btn-import').addEventListener('click', async () => {
  const mode = document.querySelector('input[name="lib-mode"]:checked').value;
  const payload = { mode };
  if (mode === 'url') payload.url = $('lib-url').value.trim();
  else if (mode === 'html') payload.html = $('lib-html').value.trim();
  else payload.source = $('lib-source').value.trim();
  if (!payload[mode]) return setStatus('lib-status', '请先填写输入内容', 'err');
  $('lib-btn-import').disabled = true;
  setStatus('lib-status', '抓取入库中…');
  try {
    const data = await api('/api/library/import', payload);
    libState.selected.add(data.item.id);
    setStatus('lib-status', `✓ 已入库 #${data.item.id} ${data.item.name}（未导出）`, 'ok');
    await refreshLib();
  } catch (e) { setStatus('lib-status', e.message, 'err'); }
  finally { $('lib-btn-import').disabled = false; }
});

async function libValidate(scope) {
  if (scope === 'selected' && !libState.selected.size) return setStatus('lib-status', '请先勾选要校验的源', 'err');
  $('lib-btn-validate-all').disabled = $('lib-btn-validate-due').disabled = true;
  setStatus('lib-status', '批量校验中（礼貌限频，可能需数分钟）…');
  try {
    const data = await api('/api/library/validate', { scope, ids: [...libState.selected], days: libState.days });
    setStatus('lib-status', `✓ 校验 ${data.total} 条，成功 ${data.successful} 条（成功时间已自动记录）`, 'ok');
    await refreshLib();
  } catch (e) { setStatus('lib-status', e.message, 'err'); }
  finally { $('lib-btn-validate-all').disabled = $('lib-btn-validate-due').disabled = false; }
}
$('lib-btn-validate-all').addEventListener('click', () => libValidate('all'));
$('lib-btn-validate-due').addEventListener('click', () => libValidate('due'));

async function libExport(scope) {
  if (scope === 'selected' && !libState.selected.size) return setStatus('lib-status', '请先勾选要导出的源', 'err');
  try {
    const data = await api('/api/library/export', { scope, ids: [...libState.selected] });
    const name = 'sources-' + scope + '-' + new Date().toISOString().slice(0, 10) + '.json';
    download(name, JSON.stringify(data.items, null, 2) + '\n');
    setStatus('lib-status', `✓ 已导出 ${data.count} 条（${name}）`, 'ok');
  } catch (e) { setStatus('lib-status', e.message, 'err'); }
}
$('lib-btn-export-selected').addEventListener('click', () => libExport('selected'));
$('lib-btn-export-success').addEventListener('click', () => libExport('successful'));
$('lib-btn-select-all').addEventListener('click', () => {
  libState.selected = new Set(libState.items.map((x) => x.id));
  renderLibTable();
});
$('lib-btn-clear-sel').addEventListener('click', () => { libState.selected.clear(); renderLibTable(); });
$('lib-check-all').addEventListener('change', (e) => {
  libState.selected = e.target.checked ? new Set(libState.items.map((x) => x.id)) : new Set();
  renderLibTable();
});
$('lib-btn-delete').addEventListener('click', async () => {
  if (!libState.selected.size) return setStatus('lib-status', '请先勾选要删除的源', 'err');
  if (!window.confirm(`确定从源库删除选中的 ${libState.selected.size} 条？不会改动 sources/*.json`)) return;
  try {
    const data = await api('/api/library/delete', { ids: [...libState.selected] });
    libState.selected.clear();
    setStatus('lib-status', `✓ 已删除 ${data.deleted} 条`, 'ok');
    await refreshLib();
  } catch (e) { setStatus('lib-status', e.message, 'err'); }
});
$('lib-btn-refresh').addEventListener('click', refreshLib);
$('lib-days').addEventListener('change', (e) => {
  libState.days = Number(e.target.value) || 3;
  refreshLib();
});
