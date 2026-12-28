/** 详情抽屉与导入弹窗 */
import { ICONS, $, api, copyText, download, esc, fmt, toast, toBookSource } from './utils.js';
import { state } from './state.js';
import { actions } from './bridge.js';

export async function openDetail(id) {
  try {
    const data = await api('/api/library/' + id);
    state.detailItem = data.item;
    state.currentDetailId = id; state.detailTab = 'overview';
    const x = state.detailItem;
    $('drawer-name').textContent = x.name || '书源详情';
    $('drawer-sub').innerHTML = '<span class="tag">#' + x.id + '</span><span class="tag ' + (x.successful ? 'ok' : x.disposition === 'QUARANTINE' ? 'danger' : x.disposition === 'REVIEW' ? 'warn' : '') + '">' + esc(x.successful ? '已成功 · ENABLE' : (x.disposition || '未校验')) + '</span><span class="tag">' + esc(x.type_label) + '</span>';
    document.querySelectorAll('#drawer-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === 'overview'));
    renderDrawerBody();
    $('drawer-mask').classList.add('open'); $('detail-drawer').classList.add('open');
  } catch (e) { toast('加载详情失败：' + e.message, 'err'); }
}
function renderDrawerBody() {
  const x = state.detailItem;
  if (!x) return;
  if (state.detailTab === 'overview') {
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
  } else if (state.detailTab === 'log') {
    const text = x.log_md || '尚无校验日志，请先校验该源';
    $('drawer-body').innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>逐环节日志（log.md）</strong><button class="btn sm" id="drawer-copy-log">复制</button></div><div class="code-block">' + esc(text) + '</div>';
    $('drawer-copy-log').addEventListener('click', () => copyText(text, '已复制脱敏日志'));
  } else if (state.detailTab === 'prompt') {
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
  if (!state.detailItem) return;
  download('source-' + state.detailItem.id + '.json', JSON.stringify(state.detailItem.source || toBookSource(state.detailItem), null, 2) + '\n');
  toast('已导出单条书源 JSON', 'ok');
});
document.querySelectorAll('#drawer-tabs .tab').forEach((t) => t.addEventListener('click', () => {
  state.detailTab = t.dataset.tab;
  document.querySelectorAll('#drawer-tabs .tab').forEach((v) => v.classList.toggle('active', v === t));
  renderDrawerBody();
}));
$('drawer-close').addEventListener('click', () => actions.closeModals());
$('drawer-done').addEventListener('click', () => actions.closeModals());
$('drawer-mask').addEventListener('click', () => actions.closeModals());

// 导入弹窗
$('btn-import').addEventListener('click', () => { $('drawer-mask').classList.add('open'); $('import-modal').classList.add('open'); });
$('import-close').addEventListener('click', () => actions.closeModals());
$('import-cancel').addEventListener('click', () => actions.closeModals());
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
    state.selected.add(data.item.id);
    actions.closeModals();
    await actions.refreshLib();
    toast('✓ 已入库 #' + data.item.id + ' ' + data.item.name + '（只入库，不导出）', 'ok');
  } catch (e) { toast('入库失败：' + e.message, 'err'); }
  finally { $('import-submit').disabled = false; }
});

Object.assign(actions, { openDetail });
