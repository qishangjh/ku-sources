/** 分组管理弹窗：新建、改名、删除迁移、排序与批量打标签 */
import { $, api, esc, toast } from './utils.js';
import { state } from './state.js';
import { actions } from './bridge.js';

export function openGroupModal() {
  $('drawer-mask').classList.add('open');
  $('group-modal').classList.add('open');
  renderGroupModal();
}
export function renderGroupModal() {
  const groups = state.groupStats.groups || [];
  $('gm-group-count').textContent = '共 ' + groups.length + ' 个';
  $('gm-sel-n').textContent = state.selected.size + ' 条';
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
    state.groupStats = data.groups || state.groupStats;
    await actions.refreshLib();
    renderGroupModal();
    toast('✓ ' + msg, 'ok');
  } catch (e) { toast('操作失败：' + e.message, 'err'); }
}

$('btn-group-manage').addEventListener('click', openGroupModal);
$('btn-group-manage-bar').addEventListener('click', openGroupModal);
$('btn-batch-group').addEventListener('click', () => { if (!state.selected.size) return toast('请先勾选要分组的书源', 'err'); openGroupModal(); $('gm-batch-name').focus(); });
$('group-close').addEventListener('click', () => actions.closeModals());
$('group-done').addEventListener('click', () => actions.closeModals());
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
  if (!state.selected.size) return toast('请先勾选要分组的书源', 'err');
  const group = $('gm-batch-name').value.trim();
  if (!group) return toast('请选择或输入分组名', 'err');
  const action = $('gm-action').value;
  try {
    const data = await api('/api/library/group/batch', { ids: [...state.selected], action, group });
    state.groupStats = data.groups || state.groupStats;
    await actions.refreshLib();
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
  const names = (state.groupStats.groups || []).map((g) => g.name);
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

Object.assign(actions, { openGroupModal, renderGroupModal });
