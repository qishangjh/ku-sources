/** 通用工具、图标与静态常量（不依赖任何业务状态） */

export const ICONS = {
  filter: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  db: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg>',
  shield: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  clock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  empty: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>'
};

export const COLS = [
  { key: 'check', label: '', w: 40, min: 40, fixed: true },
  { key: 'order', label: '顺序', w: 62, min: 62, fixed: true },
  { key: 'id', label: 'ID', w: 52, min: 52 },
  { key: 'name', label: '名称', w: 120, min: 60 },
  { key: 'group_name', label: '分组（可改）', w: 125, min: 70, filter: 'group' },
  { key: 'type_label', label: '类型', w: 72, min: 60, filter: 'type' },
  { key: 'error_label', label: '失败类型', w: 110, min: 60 },
  { key: 'url', label: '站点地址 / 来源', w: 145, min: 60 },
  { key: 'last_checked_at', label: '最近校验', w: 120, min: 60 },
  { key: 'last_validated_at', label: '成功时间', w: 100, min: 60, filter: 'status' },
  { key: 'action', label: '操作', w: 160, min: 60 }
];

export const WIDTH_KEY = 'ku-sources.lib.colWidths.v4';
export const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'success', label: '成功基线（无复测异常）' },
  { key: 'baseline', label: '全部成功基线（含复测异常）' },
  { key: 'confirmed', label: '本地实测通过（四链命中）' },
  { key: 'diagnostic', label: '成功基线但复测未通过' },
  { key: 'fail', label: '未成功（含未校验）' },
  { key: 'null', label: '未校验成功（成功时间为空）' },
  { key: 'due3', label: '3 天前未成功' },
  { key: 'due7', label: '7 天前未成功' },
  { key: 'due30', label: '30 天前未成功' },
  { key: 'audit', label: '审核中（含审核标签）' },
  { key: 'ungrouped', label: '未分组' }
];
export const VIEW_TITLES = { library: '源库管理', step1: '单条制作 · 输入', step2: '单条制作 · 预览与修改', step3: '单条制作 · 日志与 AI 求助', debug: '分阶段调试台', ops: '任务与备份' };
export const REASON_ZH = { exact_root: '同根 URL', same_rules: '规则签名一致', similar_url: 'URL 高相似', similar_name: '名称高相似' };
export const SIMILAR_REASON_ZH = { exact_root: '同根 URL', same_rules: '规则签名一致', similar_url: 'URL 高相似', similar_name: '名称高相似', same_host: '同域名' };

export const $ = (id) => document.getElementById(id);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.innerHTML = (kind === 'ok' ? ICONS.check : '') + '<span>' + esc(msg) + '</span>';
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

// 后端时间均为 UTC ISO（带 Z），统一按浏览器本地时区展示，避免与「任务与备份」差 8 小时
function localStamp(s) {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s).replace('T', ' ');
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export function fmt(s) { return s ? localStamp(s).slice(0, 19) : '—'; }
export function fmtShort(s) { return s ? localStamp(s).slice(5, 16) : '—'; }

export async function api(path, body, method) {
  const m = method || (body === undefined ? 'GET' : 'POST');
  // 统一走 /api/v1：只返回统一信封（业务数据在 data.data），不再复制顶层旧字段，响应约减半
  const url = path.startsWith('/api/') ? '/api/v1/' + path.slice('/api/'.length) : path;
  const resp = await fetch(url, m === 'GET' || m === 'DELETE' ? { method: m } : {
    method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
  });
  const envelope = await resp.json();
  if (!resp.ok || (envelope.code !== undefined && envelope.code !== 0)) throw new Error(envelope.message || ('HTTP ' + resp.status));
  // 解包统一信封：payload 在 envelope.data；旧格式（无 success 标记）保持整包兼容
  if (envelope && typeof envelope === 'object' && envelope.success === true && 'data' in envelope) {
    return envelope.data === undefined ? null : envelope.data;
  }
  return envelope;
}

export function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function copyText(text, msg) {
  navigator.clipboard.writeText(text).then(() => toast(msg, 'ok')).catch(() => toast('复制权限受限，请手动全选复制', 'err'));
}

export function splitTags(s) { return String(s || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean); }
export function dueCutoff(d) { return Date.now() - d * 86400000; }
export function isDue(item, d) { return item.last_validated_at === null || Date.parse(item.last_validated_at) < dueCutoff(d); }
/** 校验新鲜度：规则已变更 / 已过期（默认 3 天）/ 新鲜；仅 UI 提示，不参与启停判定 */
export function freshnessOf(item, d = 3) {
  if (item?.error_type === 'RULES_CHANGED' || item?.verdict === 'stale') return 'rules_changed';
  if (isDue(item, d)) return 'overdue';
  return 'fresh';
}
export function toBookSource(x) {
  return x.source ? x.source : { bookSourceName: x.name, bookSourceUrl: x.url, bookSourceType: x.type, bookSourceGroup: x.group_name };
}

export function parseMergeJson(text) {
  const parsed = JSON.parse(text);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  if (!arr.length || arr.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) {
    throw new Error('合并结果必须是书源 JSON 对象，或由书源对象组成的数组');
  }
  return arr;
}

export function applyResultSummary(lib) {
  return lib.successful ? '校验通过（valid / ENABLE）' : '校验未通过：' + (lib.error_label || lib.verdict || '未知原因') + '（原因已计入分组）';
}
