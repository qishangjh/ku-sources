'use strict';
/**
 * 生成「重复/相似书源合并」AI 求助 prompt（已脱敏）。
 * 输入 groups: [{ reasons?: string[], draft?: BookSource, rows: row[] }]
 * 输出：可直接粘贴给 Agent 的 Markdown，要求把每组重复书源合并成 1 条可用 BookSource JSON。
 */
const { redactDeep, assertNoPlaintextSecrets, PROMPT_TEMPLATE_VERSION } = require('../mvp/src/prompt');

const DIFF_FIELDS = ['searchUrl', 'exploreUrl', 'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore'];

const REASON_ZH = {
  exact_root: '同根 URL',
  same_rules: '规则签名一致',
  similar_url: 'URL 高相似',
  similar_name: '名称高相似',
  same_host: '同域名',
};

function isRowSuccess(row) {
  return Boolean(row) && row.last_validated_at_ms !== null && row.last_validated_at_ms !== undefined
    && row.disposition === 'ENABLE' && row.verdict === 'valid';
}

function statusText(row) {
  if (isRowSuccess(row)) return '已校验成功';
  if (!row.last_checked_at) return '未校验';
  const label = row.error_label || row.verdict || '未通过';
  return '未通过：' + label;
}

function safeJson(source) {
  return JSON.stringify(redactDeep(source || {}), null, 2);
}

/** 逐组差异摘要：标出各关键字段的写法种数与缺失情况，帮助 AI 取长补短。 */
function diffSummary(g) {
  const sources = [...(g.draft ? [g.draft] : []), ...(g.rows || []).map((r) => r.source || {})];
  if (sources.length < 2) return '差异摘要：单条输入，无需组内比对';
  const present = [];
  const variants = [];
  for (const field of DIFF_FIELDS) {
    const values = sources.map((s) => (s[field] === undefined || s[field] === null ? '' : String(s[field])));
    const nonEmpty = values.filter(Boolean);
    if (nonEmpty.length < sources.length) present.push(`${field} 仅 ${nonEmpty.length}/${sources.length} 条具备`);
    const distinct = new Set(nonEmpty).size;
    if (distinct > 1) variants.push(`${field} ${distinct} 种写法`);
  }
  const parts = [...variants, ...present];
  return '差异摘要：' + (parts.length ? parts.join('、') : '关键字段写法一致');
}

function buildMergePrompt(groups, { goal = '' } = {}) {
  const list = (groups || []).filter((g) => g && ((g.rows && g.rows.length) || g.draft));
  const lines = [];
  lines.push(`# 重复 / 相似书源合并求助（已脱敏 · 模板版本 ${PROMPT_TEMPLATE_VERSION}）`);
  lines.push('');
  lines.push(`目标：把下面 ${list.length} 组重复或相似书源，每组分别合并成 1 条可用的 KUreader / 酷阅 BookSource JSON。`);
  lines.push('');
  lines.push('合并要求：');
  lines.push('1. 每组只输出 1 条书源，优先保留已校验成功、字段更完整、规则更通用的写法；');
  lines.push('2. 逐项比对 searchUrl / ruleSearch / ruleBookInfo / ruleToc / ruleContent / ruleExplore，取长补短，丢弃失效或冲突的规则；');
  lines.push('3. 统一 bookSourceName、bookSourceUrl、bookSourceType，分组沿用原分组；');
  lines.push('4. 不要包含任何 Cookie、Token、账号等凭据；');
  lines.push('5. 最终只输出一个 JSON 数组（每项一条合并后的书源），不要输出解释文字；确实无法合并的组，保留校验成功的那条；');
  lines.push('6. 数组顺序必须与分组顺序一致（第 N 项对应第 N 组），方便粘贴回「应用合并结果」后按组替换旧书源并自动校验。');
  if (goal) { lines.push(''); lines.push('补充目标：' + goal); }

  list.forEach((g, gi) => {
    const count = (g.rows || []).length + (g.draft ? 1 : 0);
    lines.push('');
    lines.push(`## 第 ${gi + 1} 组（${count} 条）`);
    if (Array.isArray(g.reasons) && g.reasons.length) {
      lines.push('相似原因：' + g.reasons.map((r) => REASON_ZH[r] || r).join('、'));
    }
    lines.push(diffSummary(g));
    let n = 0;
    if (g.draft) {
      n += 1;
      lines.push('');
      lines.push(`### 源 ${n} · 当前输入草稿 · ${g.draft.bookSourceName || '未命名'} · ${g.draft.bookSourceUrl || ''}`);
      lines.push('```json');
      lines.push(safeJson(g.draft));
      lines.push('```');
    }
    for (const row of g.rows || []) {
      n += 1;
      lines.push('');
      lines.push(`### 源 ${n} · #${row.id} ${row.name || ''} · ${row.url || ''} · 分组：${row.group_name || '无'} · ${statusText(row)}${isRowSuccess(row) ? ' ★ 已校验成功，优先保留' : ''}`);
      lines.push('```json');
      lines.push(safeJson(row.source));
      lines.push('```');
    }
  });
  lines.push('');
  const text = lines.join('\n');
  assertNoPlaintextSecrets(text, { allowRuleTokens: true });
  return text;
}

module.exports = { buildMergePrompt, REASON_ZH, isRowSuccess, diffSummary };
