/** 查重 / 相似书源、合并 prompt 与结果应用、删除确认弹窗 */
import { $, REASON_ZH, api, applyResultSummary, copyText, download, esc, parseMergeJson, toast } from './utils.js';
import { state } from './state.js';
import { actions } from './bridge.js';

export async function runDedupe() {
  $('dedupe-run').disabled = true;
  $('dedupe-summary').textContent = '检测中…';
  try {
    const data = await api('/api/library/dedupe', {
      threshold: Number($('dedupe-threshold').value) || 0.86,
      include_preserved: $('dedupe-preserved').checked,
    });
    const groups = data.groups || [];
    state.dedupeState = { groups, mergeGroups: [] };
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
      actions.openEditor(Number(b.dataset.id));
    }));
    document.querySelectorAll('[data-merge-group]').forEach((b) => b.addEventListener('click', () => {
      const g = state.dedupeState.groups[Number(b.dataset.mergeGroup)];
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
    state.dedupeState.mergeGroups = groups;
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
$('dedupe-close').addEventListener('click', () => actions.closeModals());
$('dedupe-cancel').addEventListener('click', () => actions.closeModals());
$('dedupe-run').addEventListener('click', runDedupe);
$('dedupe-preserved').addEventListener('change', runDedupe);
$('dedupe-threshold').addEventListener('change', runDedupe);
$('dedupe-list').addEventListener('change', updateDedupeCount);
$('dedupe-merge-all').addEventListener('click', () => {
  const groups = (state.dedupeState.groups || []).filter((g) => (g.items || []).length > 1);
  if (!groups.length) return toast('当前没有可合并的重复书源组', 'err');
  generateMergePrompt(groups);
});
$('dedupe-merge-copy').addEventListener('click', () => copyText($('dedupe-merge-text').value, '已复制合并 prompt，可直接粘贴给 Agent'));
$('dedupe-merge-download').addEventListener('click', () => { download('merge-prompt.md', $('dedupe-merge-text').value); toast('已下载 merge-prompt.md', 'ok'); });
$('dedupe-merge-close').addEventListener('click', () => $('dedupe-merge-panel').classList.add('hidden'));
// 合并工作流收口：把 Agent 返回的 JSON 数组按组替换旧书源，并自动校验
$('dedupe-apply').addEventListener('click', async () => {
  const text = $('dedupe-apply-text').value.trim();
  if (!text) return toast('请先粘贴 Agent 返回的合并书源 JSON', 'err');
  const groups = state.dedupeState.mergeGroups || [];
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
    await actions.refreshLib();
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
    actions.closeModals(); await actions.refreshLib();
    toast('✓ 已删除 ' + data.deleted + ' 条重复书源', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
});
$('btn-delete-selected').addEventListener('click', () => {
  if (!state.selected.size) return toast('请先勾选要删除的书源', 'err');
  $('delete-text').innerHTML = '将从本机源库删除选中的 <strong>' + state.selected.size + '</strong> 条书源，操作不可撤销；<strong>不会改动 sources/*.json</strong>。';
  $('drawer-mask').classList.add('open'); $('delete-modal').classList.add('open');
});
$('delete-close').addEventListener('click', () => actions.closeModals());
$('delete-cancel').addEventListener('click', () => actions.closeModals());
$('delete-confirm').addEventListener('click', async () => {
  const ids = [...state.selected];
  try {
    const data = await api('/api/library/delete', { ids });
    state.selected.clear(); actions.closeModals();
    await actions.refreshLib();
    toast('✓ 已删除 ' + data.deleted + ' 条，sources/*.json 未改动', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
});

Object.assign(actions, { runDedupe });
