'use strict';
/**
 * 合并手机客户端（酷阅 / Legado 内核）导出的书源校验结果。
 *
 * 客户端校验完成后会把失败原因写进 `bookSourceGroup`（如「网站失效」「搜索失效」「发现目录失效」
 * 「js失效」「校验超时」），同时在 `bookSourceComment` 首行追加 `// Error: xxx`。
 * 约定：**分组里没有失效类标签的即为校验成功**。
 *
 * 本模块只做纯解析与匹配规划（不写库），写库由 LibraryStore.applyClientValidation 完成。
 */
const FAIL_TOKEN_RE = /失效|校验超时/;
const ERROR_COMMENT_RE = /^\/\/\s*Error:\s*([^\r\n]*)/;

function splitGroupTokens(name) {
  return String(name || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}

/** 取注释里的客户端报错首行（没有则返回空串）。 */
function extractErrorComment(comment) {
  const m = String(comment || '').match(ERROR_COMMENT_RE);
  return m ? String(m[1] || '').trim() : '';
}

/** 把客户端报错文本归一成短标签（用于分组与失败类型）。 */
function normalizeClientError(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (/下载链接为空/.test(raw)) return '下载链接为空';
  if (/js执行超时|js\s*执行超时/i.test(raw)) return 'js执行超时';
  if (/timeout|timed out|超时/i.test(raw)) return '校验超时';
  if (/failed to connect|connection (reset|abort)|Failed to connect/i.test(raw)) return '无法连接';
  return raw.replace(/\s+/g, ' ').slice(0, 40);
}

/**
 * 解析一条客户端书源：
 * - failTokens：分组里的失效类标签（保持原顺序）
 * - errorComment：注释里的客户端报错
 * - okByGroup：是否未标失效（用户口径）
 * - ok：综合判定（默认还要求没有 Error 注释；groupOnly 时只看分组）
 */
function parseClientSource(source, { groupOnly = false } = {}) {
  const url = String(source?.bookSourceUrl || '').trim();
  const type = Number(source?.bookSourceType ?? 0);
  const tokens = splitGroupTokens(source?.bookSourceGroup);
  const failTokens = tokens.filter((t) => FAIL_TOKEN_RE.test(t));
  const errorComment = extractErrorComment(source?.bookSourceComment);
  const okByGroup = failTokens.length === 0;
  const ok = groupOnly ? okByGroup : (okByGroup && !errorComment);
  const failGroups = ok ? [] : (failTokens.length ? failTokens : [normalizeClientError(errorComment) || '客户端校验未通过']);
  return {
    key: `${url.toLowerCase()}|${type}`,
    url, type,
    name: String(source?.bookSourceName || ''),
    group: String(source?.bookSourceGroup || ''),
    tokens, failTokens, errorComment, okByGroup, ok, failGroups,
  };
}

/** 归一化站点地址（去 # 后缀 / 查询串 / 末尾斜杠），仅用于报告未命中书源的候选参考。 */
function normalizeUrl(url) {
  return String(url || '').trim().toLowerCase().replace(/#.*$/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
}

/**
 * 规划合并：把客户端导出与本地源库按 identity_key 对齐。
 * @returns {{ entries: object[], unmatched: object[], summary: object }}
 *   entries: [{ id, ok, failGroups, clientGroup, clientError, name, url, type }]
 */
function planClientMerge(sources, rows, { groupOnly = false } = {}) {
  const list = Array.isArray(sources) ? sources : [];
  const byKey = new Map((rows || []).map((r) => [r.identity_key, r]));
  const byNorm = new Map();
  for (const r of rows || []) {
    const k = normalizeUrl(r.url);
    if (!byNorm.has(k)) byNorm.set(k, []);
    byNorm.get(k).push(r);
  }
  const entries = [];
  const unmatched = [];
  const failCounts = {};
  let success = 0, failed = 0, errorOnly = 0;
  for (const src of list) {
    const parsed = parseClientSource(src, { groupOnly });
    const row = byKey.get(parsed.key);
    if (!row) {
      const cands = byNorm.get(normalizeUrl(parsed.url)) || [];
      unmatched.push({
        name: parsed.name, url: parsed.url, type: parsed.type, group: parsed.group,
        ok: parsed.ok, fail_groups: parsed.failGroups,
        candidates: cands.map((r) => ({ id: r.id, name: r.name, url: r.url, type: r.type })),
      });
      continue;
    }
    if (parsed.ok) success += 1;
    else {
      failed += 1;
      if (parsed.failTokens.length === 0 && parsed.errorComment) errorOnly += 1;
      const label = parsed.failGroups[0];
      failCounts[label] = (failCounts[label] || 0) + 1;
    }
    entries.push({
      id: row.id, ok: parsed.ok, failGroups: parsed.failGroups,
      clientGroup: parsed.group, clientError: parsed.errorComment,
      name: parsed.name, url: parsed.url, type: parsed.type,
    });
  }
  const failGroups = Object.entries(failCounts).sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count }));
  return {
    entries,
    unmatched,
    summary: {
      total_export: list.length,
      matched: entries.length,
      unmatched: unmatched.length,
      success,
      failed,
      error_comment_only: errorOnly,
      group_only: Boolean(groupOnly),
      fail_groups: failGroups,
    },
  };
}

module.exports = {
  FAIL_TOKEN_RE, splitGroupTokens, extractErrorComment, normalizeClientError,
  parseClientSource, planClientMerge, normalizeUrl,
};
