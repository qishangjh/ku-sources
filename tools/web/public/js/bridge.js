/**
 * 跨模块动作注册表：各模块在加载时注册自己提供的动作，其他模块通过 actions 调用。
 * 用运行时注入代替循环 import，保持模块依赖为单向树。
 */
export const actions = {
  // library.js
  refreshLib: null, renderAll: null, renderHead: null, renderSidebar: null, renderCounts: null,
  setFilter: null, clearFilters: null, closePopover: null, openFilterPopover: null,
  // groups.js
  openGroupModal: null, renderGroupModal: null,
  // dedupe.js
  runDedupe: null,
  // detail.js
  openDetail: null,
  // similar.js
  loadSimilar: null, hideSimilar: null,
  // editor.js
  openEditor: null, resetEditor: null, showView: null, renderFormFields: null, syncJsonFromForm: null,
  // debug.js / visual.js
  refreshDebugOptions: null,
  getDebugSources: null,
  renderVisual: null,
  // main.js
  closeModals: null,
};
