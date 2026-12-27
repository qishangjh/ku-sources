'use strict';
/** 统一逐环节日志 Markdown（CLI / Web / 源库共用）。 */
const { redactUrl } = require('./check');
const { assertNoPlaintextSecrets } = require('./prompt');

function makeLogMd(source, result, notes = []) {
  const sm = result.stage_matrix || {};
  const md = [
    '# 单条书源校验日志',
    '',
    `- 书源：${source.bookSourceName || '<未命名>'} | ${redactUrl(source.bookSourceUrl || '')}`,
    `- 时间：${result.checked_at} ｜ 耗时：${result.duration_ms}ms`,
    `- 结论：${result.verdict} / ${result.disposition} ｜ all_four_pass=${result.all_four_pass}`,
    `- 酷阅诊断分组：${(result.kuyue_groups || []).join('、') || '无'}（仅诊断，不自动禁用）`,
    notes.length ? `- 网页提取说明：${notes.join('；')}` : '',
    '',
    '## 逐环节日志',
    ...(result.log || []).map((x) => `- [${x.at}] ${x.phase}: ${x.message}`),
    '',
    '## 五列矩阵',
    '| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |',
    '|---|---|---|---:|---|',
    ...['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
      const c = sm[k] || {};
      return `| ${k} | ${c.status || '-'} | ${c.error_kind || '-'} | ${c.latency_ms || 0} | ${c.reason || '-'} |`;
    }),
  ].filter((x) => x !== '').join('\n') + '\n';
  assertNoPlaintextSecrets(md);
  return md;
}

module.exports = { makeLogMd };
