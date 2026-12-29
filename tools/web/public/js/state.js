/** 前端共享状态（单一数据源，模块间通过同一对象引用读写） */
import { COLS, WIDTH_KEY } from './utils.js';

let widths = {};
try { widths = JSON.parse(localStorage.getItem(WIDTH_KEY) || '{}'); } catch (_) { widths = {}; }
COLS.forEach((c) => { if (typeof widths[c.key] !== 'number' || widths[c.key] < c.min) widths[c.key] = c.w; });

export const state = {
  widths,
  items: [], // 当前页行（服务端分页，不再缓存全量 682 条）
  pagination: { page: 1, page_size: 50, total: 0, pages: 1 },
  facets: null, // 服务端分面计数（侧栏与筛选弹窗）
  debugOptions: null, // 调试台下拉全量简表（进入调试台时按需加载）
  stats: { total: 0, successful: 0, due_not_successful_within_days: 0, days: 3, last_checked_at: null },
  groupStats: { groups: [], auto_tags: [], ungrouped: 0 },
  days: 3,
  page: 1,
  pageSize: 50,
  sortMode: 'manual',
  filters: { status: 'all', group: 'all', type: 'all', auto: 'all', search: '' },
  popoverCol: null,
  selected: new Set(),
  currentDetailId: null,
  detailTab: 'overview',
  detailItem: null,
  validating: false,
  extractNotes: [],
  step3: { source: null, result: null, logMd: '', prompt: '' },
  editingId: null, // 当前在 step2 编辑的源库书源 id（null 表示新草稿）
  similarState: { current: null, items: [], excludeId: 0 },
  candidateState: {
    candidates: [], selectedId: null, recommendedIds: [], selectedReason: '',
    order: [], collapsed: new Set(), diffOpen: false, editingId: null, url: '',
  },
  dedupeState: { groups: [] },
  dragId: null,
  searchTimer: null,
};

export function saveWidths() {
  try { localStorage.setItem(WIDTH_KEY, JSON.stringify(state.widths)); } catch (_) {}
}
export function resetWidths() {
  COLS.forEach((c) => { state.widths[c.key] = c.w; });
  try { localStorage.removeItem(WIDTH_KEY); } catch (_) {}
}
