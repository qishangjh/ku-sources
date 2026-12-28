/** 相似书源并排对比、合并 prompt 与应用合并结果 */
import { $, SIMILAR_REASON_ZH, api, applyResultSummary, copyText, download, esc, parseMergeJson, toast } from './utils.js';
import { state } from './state.js';
import { actions } from './bridge.js';

export function hideSimilar() {
  state.similarState = { current: null, items: [], excludeId: 0 };
  $('similar-card').classList.add('hidden');
  $('similar-merge-panel').classList.add('hidden');
}
export async function loadSimilar(source, excludeId) {
  if (!source || !source.bookSourceUrl) { hideSimilar(); return; }
  try {
    const data = await api('/api/library/similar', { source, exclude_id: excludeId || 0, threshold: 0.6 });
    state.similarState = { current: source, items: data.items || [], excludeId: excludeId || 0 };
    renderSimilar();
  } catch (e) { hideSimilar(); }
}
function renderSimilar() {
  const items = state.similarState.items || [];
  if (!items.length) { hideSimilar(); return; }
  const cur = state.similarState.current || {};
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
  document.querySelectorAll('#similar-list [data-edit-id]').forEach((b) => b.addEventListener('click', () => actions.openEditor(Number(b.dataset.editId))));
  document.querySelectorAll('#similar-list [data-detail-id]').forEach((b) => b.addEventListener('click', () => actions.openDetail(Number(b.dataset.detailId))));
}
$('similar-hide').addEventListener('click', () => $('similar-card').classList.add('hidden'));
$('similar-merge').addEventListener('click', async () => {
  const items = state.similarState.items || [];
  if (!items.length) return toast('当前没有相似书源可合并', 'err');
  try {
    const reasons = [...new Set(items.flatMap((x) => x.reasons || []))];
    const data = await api('/api/library/merge-prompt', { groups: [{ ids: items.map((x) => x.id), reasons, source: state.similarState.current }] });
    state.similarState.mergeIds = [...new Set([...items.map((x) => x.id), ...(state.editingId ? [state.editingId] : [])])];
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
  const ids = [...new Set([...(state.similarState.mergeIds || []), ...((state.similarState.items || []).map((x) => x.id)), ...(state.editingId ? [state.editingId] : [])])];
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
    await actions.refreshLib();
    await actions.openEditor(lib.id);
  } catch (e) { toast('应用合并结果失败：' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = label; }
});

Object.assign(actions, { loadSimilar, hideSimilar });
