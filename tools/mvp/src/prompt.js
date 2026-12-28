'use strict';
/**
 * Generate a ready-to-copy AI prompt from the validation log.
 * Fail-closed redaction: assert no plaintext credentials before returning.
 */
const SECRET_PATTERNS = [
  /github_pat_[A-Za-z0-9_]{10,}/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/i,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /(?:cookie|token|sessionid|authorization|password)\s*[:=]\s*(?!\*{2,}|\[REDACTED\])[A-Za-z0-9._~+/=-]{4,}/i,
];
const SENSITIVE_KEYS = /(cookie|token|sessionid|authorization|password|api[_-]?key|secret|x-argus|x-ladon)/i;

function redactDeep(value, key = '') {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    let s = value;
    // 同一规则字符串里可能出现多次站点 token= 模板，必须全局替换，否则残留会触发 fail-closed 断言
    for (const p of SECRET_PATTERNS) s = s.replace(new RegExp(p.source, p.flags.includes('g') ? p.flags : p.flags + 'g'), '[REDACTED]');
    return s;
  }
  if (typeof value !== 'object') return value;
  if (SENSITIVE_KEYS.test(key) && typeof value !== 'boolean' && typeof value !== 'number') return '[REDACTED]';
  if (Array.isArray(value)) return value.map((x) => redactDeep(x, key));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, k);
  return out;
}

function assertNoPlaintextSecrets(text, { allowRuleTokens = false } = {}) {
  // 本机源库保真读取时，规则内可能含站点公开 API 的 token= 模板代码（非用户凭据）；
  // 仅放宽第 5 条宽泛模式，真实凭据（PAT / ghp_ / Bearer / JWT）仍一律 fail-closed 阻断。
  const patterns = allowRuleTokens ? SECRET_PATTERNS.slice(0, 4) : SECRET_PATTERNS;
  for (const p of patterns) {
    if (p.test(text)) throw new Error('脱敏断言失败：检测到明文凭据，已阻断输出');
  }
  return true;
}

function buildPrompt({ source, result, extractNotes = [], scope = 'full', goal = '' }) {
  const safeSource = redactDeep(source);
  const jsonText = scope === 'rules_only'
    ? JSON.stringify({
        bookSourceName: safeSource.bookSourceName,
        bookSourceUrl: safeSource.bookSourceUrl,
        bookSourceType: safeSource.bookSourceType,
        searchUrl: safeSource.searchUrl,
        exploreUrl: typeof safeSource.exploreUrl === 'string' && safeSource.exploreUrl.length > 800
          ? safeSource.exploreUrl.slice(0, 800) + '…(已截断)'
          : safeSource.exploreUrl,
        ruleSearch: safeSource.ruleSearch, ruleBookInfo: safeSource.ruleBookInfo,
        ruleToc: safeSource.ruleToc, ruleContent: safeSource.ruleContent,
        ruleExplore: safeSource.ruleExplore,
      }, null, 2)
    : JSON.stringify({
        ...safeSource,
        exploreUrl: typeof safeSource.exploreUrl === 'string' && safeSource.exploreUrl.length > 1500
          ? safeSource.exploreUrl.slice(0, 1500) + '…(已截断，原长 ' + safeSource.exploreUrl.length + ' 字符，可用 --scope full 查看完整文件)'
          : safeSource.exploreUrl,
      }, null, 2);

  const sm = result.stage_matrix || {};
  const zh = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
  const matrix = ['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
    const c = sm[k] || {};
    return `| ${zh[k]} | ${c.status || '-'} | ${c.error_kind || '-'} | ${c.latency_ms || 0} | ${c.reason || '-'} |`;
  }).join('\n');

  const steps = (result.steps || []).map((s) =>
    `- \`${s.field}\`: ${s.status}${s.errorKind ? ' (' + s.errorKind + ')' : ''}${s.hits !== undefined ? ' hits=' + s.hits : ''}${s.value ? ' → ' + String(s.value).slice(0, 140) : ''}`
  ).join('\n') || '- 无逐环节记录';

  const events = (result.sandbox_events || []).map((e) => `- ${e.phase}: ${e.kind} — ${e.reason || e.message || ''}`).join('\n') || '- 无';

  const prompt = [
    '# 书源问题求助（请帮我修复这条 Legado/KUreader 书源）',
    '',
    '> 隐私提醒：以下内容已做脱敏，请**不要**在回复中要求我提供个人 Cookie、登录态、GitHub PAT 或任何鉴权凭据。',
    '',
    '## 1. 基本信息',
    `- 书源名称：${safeSource.bookSourceName || ''}`,
    `- 书源地址：${safeSource.bookSourceUrl || ''}`,
    `- 类型：bookSourceType=${safeSource.bookSourceType}（0小说/1音频/2漫画/3文件/4视频）`,
    `- 目标网页：${result.source_url || safeSource.bookSourceUrl || ''}`,
    extractNotes.length ? `- 网页提取说明：${extractNotes.join('；')}` : '',
    '',
    '## 2. 校验结论（酷阅口径）',
    `- verdict: ${result.verdict} ｜ disposition: ${result.disposition} ｜ authoritative: ${result.authoritative}`,
    `- all_four_pass: ${result.all_four_pass}`,
    `- 酷阅诊断分组：${(result.kuyue_groups || []).join('、') || '无'}（仅诊断，不自动禁用）`,
    `- 校验时间：${result.checked_at} ｜ 耗时：${result.duration_ms}ms`,
    '',
    '## 3. 五列分项矩阵',
    '| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |',
    '|---|---|---|---:|---|',
    matrix,
    '',
    '## 4. 逐环节规则命中日志',
    steps,
    '',
    '## 5. 沙箱事件（脚本/联网拦截）',
    events,
    '',
    '## 6. 书源 JSON（已脱敏）',
    '```json',
    jsonText,
    '```',
    '',
    '## 7. 我想让你做什么',
    goal ? `- 用户诉求：${goal}` : '- 用户诉求：请定位失败环节，给出可直接替换的规则字段或一条修复后的完整书源 JSON。',
    '- 请按「搜索 → 发现 → 详情 → 目录 → 正文」逐项说明原因，优先给出声明式（CSS/JSONPath）修复方案；',
    '- 若必须使用 `@js:` / `<js>`，请说明依赖的客户端环境与可能的登录要求；',
    '- 返回 JSON 时请用 ```json 代码块包裹，方便我直接粘贴回工具复验。',
  ].filter((x) => x !== '').join('\n');

  assertNoPlaintextSecrets(prompt);
  return prompt;
}

module.exports = { buildPrompt, redactDeep, assertNoPlaintextSecrets };
