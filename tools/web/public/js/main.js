/** 前端入口：装配各模块、关闭弹窗与初始化渲染 */
import { $, VIEW_TITLES, toast } from './utils.js';
import { actions } from './bridge.js';
import { initTheme } from './theme.js';
import './library.js';
import './groups.js';
import './dedupe.js';
import './detail.js';
import './similar.js';
import './editor.js';
import './visual.js';
import './debug.js';
import './ops.js';

export function closeModals() {
  $('drawer-mask').classList.remove('open'); $('detail-drawer').classList.remove('open');
  $('import-modal').classList.remove('open'); $('delete-modal').classList.remove('open');
  $('dedupe-modal').classList.remove('open'); $('group-modal').classList.remove('open');
  $('restore-modal').classList.remove('open');
  $('repair-modal')?.classList.remove('open');
}
actions.closeModals = closeModals;

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { actions.closePopover(); closeModals(); closeSidebar(); } });

function closeSidebar() {
  document.querySelector('.sidebar')?.classList.remove('open');
  $('sidebar-mask')?.classList.remove('open');
}
$('menu-toggle')?.addEventListener('click', () => {
  const sidebar = document.querySelector('.sidebar');
  const open = sidebar.classList.toggle('open');
  $('sidebar-mask')?.classList.toggle('open', open);
});
$('sidebar-mask')?.addEventListener('click', closeSidebar);
document.querySelectorAll('.sidebar .nav-item, .sidebar .side-filter').forEach((b) => b.addEventListener('click', closeSidebar));
actions.closeSidebar = closeSidebar;

initTheme();
actions.renderFormFields();
actions.initOps?.();
actions.refreshLib().catch((e) => toast('加载源库失败：' + e.message, 'err'));
const initialView = location.hash.replace('#', '');
if (VIEW_TITLES[initialView]) actions.showView(initialView);
const syncViewFromHash = () => {
  const v = location.hash.replace('#', '');
  if (VIEW_TITLES[v]) actions.showView(v, { updateHash: false });
};
window.addEventListener('hashchange', syncViewFromHash);
window.addEventListener('popstate', syncViewFromHash);
