/** 分阶段调试台：只读逐级实测，三视图展示（可视化 / 解析结果 / 原始日志） */
import { $, api, esc, toast } from './utils.js';
import { actions } from './bridge.js';

const STAGES = [
  { key: 'search', label: '搜索' }, { key: 'discovery', label: '发现' },
  { key: 'info', label: '详情' }, { key: 'toc', label: '目录' }, { key: 'content', label: '正文' },
];
let draftSource = null;
let lastResult = null;

export async function refreshDebugOptions() {
  const sel = $('dbg-source-select');
  if (!sel) return;
  let items = [];
  try { items = (await actions.getDebugOptions?.()) || actions.getDebugSources?.() || []; }
  catch (_) { items = actions.getDebugSources?.() || []; }
  const prev = sel.value;
  sel.innerHTML = '<option value="">— 选择源库书源 —</option>' + items.map((x) =>
    `<option value="${x.id}">#${x.id} ${esc(x.name)}${x.successful ? ' · 成功基线' : ''}</option>`).join('');
  if (prev && items.some((x) => String(x.id) === prev)) sel.value = prev;
}

function paintVisual(d) {
  const sm = d.stage_matrix || {};
  const cards = STAGES.map((st) => {
    const c = sm[st.key];
    if (!c) return `<div class="dbg-card muted"><strong>${st.label}</strong><span class="hint">未纳入本次筛选</span></div>`;
    const cls = c.status === 'passed' ? 'ok' : c.status === 'failed' ? 'danger' : c.status === 'needs_client_test' ? 'warn' : '';
    return `<div class="dbg-card ${cls}"><div><strong>${st.label}</strong> <span class="tag ${cls}">${esc(c.status || '—')}</span></div>
      <div class="dbg-reason">${esc(c.reason || c.error_kind || '—')}</div>
      <div class="hint">${Number(c.latency_ms || 0)}ms${c.error_kind ? ' · ' + esc(c.error_kind) : ''}</div></div>`;
  }).join('');
  const statusHtml = d.sample_count > 0
    ? `<span class="tag ok">真实命中 ${d.sample_count} 条</span>`
    : '<span class="tag warn">无真实命中（空结果不计通过）</span>';
  $('dbg-visual-body').innerHTML = `<div class="dbg-meta">
      <span class="tag ${d.status === 'valid' ? 'ok' : 'warn'}">${esc(d.status || '—')}</span>
      ${statusHtml}<span class="tag">${Number(d.elapsed_ms || 0)}ms</span>
      <span class="hint">只读调试 · 未写库 · 未改成功时间</span></div>
    ${d.output_preview ? `<div class="callout" style="margin:10px 0"><span>${esc(d.output_preview)}</span></div>` : ''}
    <div class="dbg-grid">${cards}</div>
    <div style="margin-top:14px"><strong style="font-size:12.5px">分类日志（${(d.log || []).length} 条）</strong>
      <div class="dbg-log">${(d.log || []).slice(0, 80).map((l) => `<div class="dbg-log-line ${l.status === 'failed' ? 'danger' : ''}"><span class="mono">[${esc(l.phase)}]</span> ${esc(l.message)}</div>`).join('')}</div></div>`;
}

function paintTab(tab) {
  document.querySelectorAll('#dbg-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('dbg-visual-pane').classList.toggle('hidden', tab !== 'visual');
  $('dbg-steps-pane').classList.toggle('hidden', tab !== 'steps');
  $('dbg-log-pane').classList.toggle('hidden', tab !== 'log');
}

function currentSourceOrigin() {
  const toOrigin = (value) => {
    try { return new URL(String(value || '').trim()).origin; } catch (_) { return ''; }
  };
  const id = $('dbg-source-select')?.value;
  if (id) {
    const row = (actions.getDebugSources?.() || []).find((x) => String(x.id) === id);
    if (row && row.url) return toOrigin(row.url);
  }
  if (draftSource && draftSource.bookSourceUrl) return toOrigin(draftSource.bookSourceUrl);
  return '';
}

function showManualCard(show = true) {
  $('dbg-manual-card')?.classList.toggle('hidden', !show);
  if (show) refreshManualSessions();
}

async function refreshManualSessions() {
  try {
    const d = await api('/api/session/manual');
    const list = d.sessions || [];
    $('dbg-manual-hint').textContent = list.length ? `已保存 ${list.length} 个站点会话（内存态）` : '尚未保存会话';
  } catch (_) { /* 状态展示失败不影响主流程 */ }
}

export async function runDebug(withManualSession = false) {
  const id = $('dbg-source-select').value;
  const payload = {
    step_filter: $('dbg-step').value,
    timeout_ms: Number($('dbg-timeout').value) || 8000,
    use_manual_session: withManualSession === true,
  };
  if (draftSource && !id) payload.source = draftSource;
  else if (id) payload.id = Number(id);
  else return toast('请先选择源库书源，或点「载入当前编辑书源」', 'err');
  const btn = $('dbg-run');
  btn.disabled = true;
  btn.textContent = '调试中…';
  $('dbg-status').textContent = '正在逐级实测（只读，不写库）…';
  try {
    const d = await api('/api/debug/stage', payload);
    lastResult = d;
    paintVisual(d);
    $('dbg-steps-body').textContent = JSON.stringify(d.steps || [], null, 2);
    $('dbg-log-body').textContent = JSON.stringify(d.log || [], null, 2);
    $('dbg-summary').textContent = `阶段 ${d.step_filter} · 真实命中 ${d.sample_count} · ${d.elapsed_ms}ms · ${d.status}`;
    $('dbg-status').textContent = '调试完成（只读，未写库、未改成功时间）。';
    if (d.manual_verification_hint) {
      $('dbg-manual-guide').textContent = d.manual_verification_hint;
      showManualCard(true);
    }
    if (d.manual_session_used) $('dbg-manual-status').textContent = '本次已使用人工验证会话（同源注入，仅内存态）。';
    toast('✓ 分阶段调试完成', 'ok');
  } catch (e) { $('dbg-status').textContent = '调试失败：' + e.message; toast('调试失败：' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = '开始调试'; }
}

document.querySelectorAll('#dbg-tabs button').forEach((b) => b.addEventListener('click', () => paintTab(b.dataset.tab)));
$('dbg-run')?.addEventListener('click', () => runDebug(false));
$('dbg-from-editor')?.addEventListener('click', () => {
  const s = actions.getEditorSource?.();
  if (!s || !s.bookSourceUrl) return toast('当前编辑器没有可调试的书源', 'err');
  draftSource = s;
  $('dbg-source-select').value = '';
  $('dbg-status').textContent = '已载入当前编辑书源（草稿），点「开始调试」即可只读实测。';
  toast('✓ 已载入当前编辑书源', 'ok');
});

$('dbg-manual-toggle')?.addEventListener('click', () => {
  const card = $('dbg-manual-card');
  const willShow = card.classList.contains('hidden');
  showManualCard(willShow);
  if (willShow) {
    const origin = currentSourceOrigin();
    $('dbg-manual-open').href = origin && /^https?:\/\//i.test(origin) ? origin : '#';
  }
});
$('dbg-source-select')?.addEventListener('change', () => {
  const origin = currentSourceOrigin();
  $('dbg-manual-open').href = origin && /^https?:\/\//i.test(origin) ? origin : '#';
});
$('dbg-manual-save')?.addEventListener('click', async () => {
  const origin = currentSourceOrigin();
  if (!origin) return toast('请先选择源库书源，或载入当前编辑书源', 'err');
  const cookie = $('dbg-manual-cookie').value.trim();
  if (!cookie) return toast('请先粘贴验证后的会话 Cookie', 'err');
  try {
    const d = await api('/api/session/manual', {
      origin, cookie, user_agent: $('dbg-manual-ua').value.trim(),
    });
    $('dbg-manual-cookie').value = '';
    $('dbg-manual-status').textContent = `已保存 ${d.origin} 的会话（${Math.round(d.ttl_ms / 60000)} 分钟后失效，仅内存态）。`;
    refreshManualSessions();
    toast('✓ 会话已保存（不写库、不回显）', 'ok');
  } catch (e) { toast('保存会话失败：' + e.message, 'err'); }
});
$('dbg-manual-clear')?.addEventListener('click', async () => {
  const origin = currentSourceOrigin();
  try {
    const d = await api('/api/session/manual' + (origin ? '?origin=' + encodeURIComponent(origin) : ''), undefined, 'DELETE');
    $('dbg-manual-status').textContent = `已清除 ${d.cleared} 个会话。`;
    refreshManualSessions();
    toast('✓ 会话已清除', 'ok');
  } catch (e) { toast('清除会话失败：' + e.message, 'err'); }
});
$('dbg-manual-run')?.addEventListener('click', () => runDebug(true));

$('dbg-compare')?.addEventListener('click', async () => {
  const id = $('dbg-source-select').value;
  const payload = { timeout_ms: Number($('dbg-timeout').value) || 8000 };
  if (draftSource && !id) payload.source = draftSource;
  else if (id) payload.id = Number(id);
  else return toast('请先选择源库书源，或点「载入当前编辑书源」', 'err');
  const btn = $('dbg-compare');
  btn.disabled = true; btn.textContent = '对照中…';
  try {
    const d = await api('/api/debug/compare', payload);
    $('dbg-compare-card').classList.remove('hidden');
    const sec = d.secondary || {};
    $('dbg-compare-summary').textContent = sec.available
      ? `并集命中：${d.union_hit ? '是' : '否'} · 仅第二引擎命中：${d.secondary_evidence_only ? '是' : '否'}`
      : '对照引擎未安装';
    $('dbg-compare-body').innerHTML = `<div class="dbg-grid">
      <div class="dbg-card ${d.primary.real_hit ? 'ok' : 'warn'}"><strong>本项目门禁引擎</strong>
        <div class="dbg-reason">${d.primary.real_hit ? '真实命中' : '未命中'} · ${esc(d.primary.status || '—')}${d.primary.error_kind ? ' · ' + esc(d.primary.error_kind) : ''}</div>
        <div class="hint">${d.primary.elapsed_ms || 0}ms · 唯一 ENABLE 判据</div></div>
      <div class="dbg-card ${sec.real_hit ? 'ok' : ''}"><strong>第二引擎对照</strong>
        <div class="dbg-reason">${sec.available ? (sec.real_hit ? '真实命中 ' + sec.sample_count + ' 条' : '未命中（空结果不计通过）') : esc(sec.reason || '未安装')}</div>
        <div class="hint">${sec.available ? (sec.elapsed_ms || 0) + 'ms · 仅补充诊断证据' : '设置 KU_FANHUA_BIN 可启用'}</div></div>
    </div>`;
    toast('✓ 对照诊断完成（未写库、未改成功时间）', 'ok');
  } catch (e) { toast('对照失败：' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = '对照第二引擎'; }
});

actions.refreshDebugOptions = refreshDebugOptions;
