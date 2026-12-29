'use strict';
/**
 * Generate a ready-to-copy AI prompt from the validation log.
 * Fail-closed redaction: assert no plaintext credentials before returning.
 *
 * v2.0.0 (AI-01 / PACK-AI):
 * - 敏感键名对字符串值优先脱敏（修复 redactDeep 字符串分支过早 return）
 * - 出口断言覆盖 session= / Cookie: 形态，同时保护规则内合法 token= 代码
 * - scope=compact + 结构化 goal + 返回契约 + 长度预算 + 模板版本 ID
 */
const fs = require('node:fs');
const path = require('node:path');
const PROMPT_TEMPLATE_VERSION = '2.0.0';

// 顺序约定：0-3 为强凭据形态，4 为宽泛关键词形态，5-6 为凭据长度形态
const SECRET_PATTERNS = [
  /github_pat_[A-Za-z0-9_]{10,}/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/i,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  // 形态判定（对齐 scripts/credential_patterns.json v1.0.0）：仅拦截右侧为字面凭据值
  // （含数字且 ≥8 字符，排除 token = match[1] / token = cookie.getCookie / password=String 等代码表达式），
  // 避免与「按形态判定、不按 token= 关键词判定」的统一口径冲突。
  /(?:^|[^A-Za-z])(?:cookie|token|sessionid|authorization|password)\s*[:=]\s*(?!\*{2,}|\[REDACTED\]|['"]?\s*[A-Za-z_$][\w$]*\s*[.[])(?=['"]?[A-Za-z0-9._~+/=-]*[0-9])['"]?[A-Za-z0-9._~+/=-]{8,}/i,
  /\b(?:session|sessionid)\s*=\s*[A-Za-z0-9._~+/-]{16,}(?!['"]?\s*\+)/i,
  /(?:^|[^A-Za-z])(?:set-)?cookie\s*[:=]\s*['"]?[^'"\n]{0,24}?[A-Za-z0-9_.-]{2,}\s*=\s*[A-Za-z0-9._~+/-]{8,}/i,
];
const STRICT_SAFE_INDEXES = [0, 1, 2, 3, 5, 6];
const SENSITIVE_KEYS = /(cookie|token|sessionid|authorization|password|api[_-]?key|secret|x-argus|x-ladon)/i;

// 字符串值的形态化脱敏：不按裸 token= 关键词替换，保护规则代码
const REDACT_PATTERNS = [
  /github_pat_[A-Za-z0-9_]{10,}/gi,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/gi,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\b(?:session|sessionid)\s*=\s*[A-Za-z0-9._~+/-]{16,}(?!['"]?\s*\+)/gi,
  /(?:^|[^A-Za-z])(?:set-)?cookie\s*[:=]\s*['"]?[^'"\n]{0,24}?[A-Za-z0-9_.-]{2,}\s*=\s*[A-Za-z0-9._~+/-]{8,}/gi,
  /(?:^|[^A-Za-z])authorization\s*[:=]\s*['"]?[A-Za-z0-9._~+/-]{20,}/gi,
];

const GOAL_TEMPLATES = {
  fix_rules: {
    title: '修复失败环节规则',
    body: '请定位失败环节，给出可直接替换的规则字段或一条修复后的完整书源 JSON；优先声明式（CSS/JSONPath）方案。',
  },
  diagnose_timeout: {
    title: '定位超时与脚本问题',
    body: '请重点分析超时、请求预算与 @js:/<js> 脚本依赖，判断是站点改版、需要客户端实测还是规则可修复；不得伪造成功结果。',
  },
  merge_rules: {
    title: '合并与取长补短',
    body: '请比较相关规则字段，给出合并后唯一可用书源，并标明保留与丢弃的依据。',
  },
};

const BUDGET = { maxSteps: 20, maxEvents: 12, maxValueChars: 140, maxJsonChars: 6000 };

function redactDeep(value, key = '') {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    // P0：敏感键名对字符串值优先脱敏（AI-01 修复点）
    if (SENSITIVE_KEYS.test(key)) return '[REDACTED]';
    let s = value;
    for (const p of REDACT_PATTERNS) s = s.replace(p, '[REDACTED]');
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
  // allowRuleTokens：仅跳过第 4 条宽泛关键词形态（规则内合法 token= 代码）；
  // PAT / ghp_ / Bearer / JWT / session= / Cookie: 形态始终 fail-closed 阻断。
  const patterns = allowRuleTokens
    ? STRICT_SAFE_INDEXES.map((i) => SECRET_PATTERNS[i])
    : SECRET_PATTERNS;
  for (const p of patterns) {
    if (p.test(text)) throw new Error('脱敏断言失败：检测到明文凭据，已阻断输出');
  }
  return true;
}

function buildGoalSection(goal) {
  let template = null;
  let userGoal = '';
  if (goal && typeof goal === 'object') {
    template = GOAL_TEMPLATES[goal.template] || null;
    userGoal = String(goal.text || goal.description || '');
  } else {
    const g = String(goal || '');
    if (GOAL_TEMPLATES[g]) template = GOAL_TEMPLATES[g];
    else userGoal = g;
  }
  const lines = [];
  if (template) {
    lines.push(`- 任务模板：${template.title}`);
    lines.push(`- 任务说明：${template.body}`);
  }
  if (userGoal) lines.push(`- 用户诉求：${userGoal}`);
  if (!lines.length) lines.push('- 用户诉求：请定位失败环节，给出可直接替换的规则字段或一条修复后的完整书源 JSON。');
  return lines.join('\n');
}

function compactContext(result) {
  const sm = result.stage_matrix || {};
  const failed = Object.entries(sm)
    .filter(([, c]) => c && c.status && c.status !== 'ok' && c.status !== 'pass')
    .map(([k]) => k);
  const errorKinds = [...new Set([
    ...failed.map((k) => sm[k] && sm[k].error_kind).filter(Boolean),
    ...(result.steps || []).filter((s) => s.status !== 'ok' && s.status !== 'pass').map((s) => s.errorKind).filter(Boolean),
  ])];
  return [
    `- 最小可复现上下文：请求方法=白名单 GET/POST 预检；失败环节=${failed.join('、') || '未标注'}；error_kind=${errorKinds.join('、') || '无'}`,
    `- 白名单 headers（仅键名）：${Object.keys(result.request_headers || {}).join('、') || '默认'}`,
  ].join('\n');
}

function buildJsonSection(safeSource, scope) {
  const ruleKeys = ['bookSourceName', 'bookSourceUrl', 'bookSourceType', 'searchUrl', 'exploreUrl',
    'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent', 'ruleExplore'];
  let obj;
  if (scope === 'rules_only' || scope === 'compact') {
    obj = {};
    for (const k of ruleKeys) if (safeSource[k] !== undefined) obj[k] = safeSource[k];
    const cap = scope === 'compact' ? 500 : 800;
    if (typeof obj.exploreUrl === 'string' && obj.exploreUrl.length > cap) {
      obj.exploreUrl = obj.exploreUrl.slice(0, cap) + `…(已截断，原长 ${obj.exploreUrl.length} 字符)`;
    }
  } else {
    obj = { ...safeSource };
    if (typeof obj.exploreUrl === 'string' && obj.exploreUrl.length > 1500) {
      obj.exploreUrl = obj.exploreUrl.slice(0, 1500) + `…(已截断，原长 ${obj.exploreUrl.length} 字符，可用 --scope full 查看完整文件)`;
    }
  }
  let text = JSON.stringify(obj, null, 2);
  let truncated = 0;
  if (text.length > BUDGET.maxJsonChars) {
    text = text.slice(0, BUDGET.maxJsonChars) + '\n…(JSON 已达长度预算并截断)';
    truncated += 1;
  }
  return { text, truncated };
}

/** Legado JSON 书源规则知识库（移植自 Tthfyth/source，MIT）：按失败阶段按需注入，避免整份塞满上下文。 */
const KNOWLEDGE_PATH = path.join(__dirname, '..', 'assets', 'rule-knowledge-base.md');
let knowledgeCache = null;
function loadRuleKnowledge() {
  if (knowledgeCache) return knowledgeCache;
  let text = '';
  try { text = fs.readFileSync(KNOWLEDGE_PATH, 'utf8'); } catch (_) { return { sections: {}, names: [] }; }
  const sections = {};
  const names = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^##\s+(\d+、[^\n]+)/);
    if (m) { current = m[1].trim(); names.push(current); sections[current] = [line]; }
    else if (current) sections[current].push(line);
  }
  knowledgeCache = {
    sections: Object.fromEntries(names.map((n) => [n, sections[n].join('\n').trim()])),
    names,
  };
  return knowledgeCache;
}
/** 按失败类型选择最相关的知识章节；总长有上限，保证 AI 上下文仍以真实日志与规则为主。 */
function selectKnowledgeSections(result = {}) {
  const { names } = loadRuleKnowledge();
  const byPrefix = (n) => names.find((x) => x.startsWith(n));
  const picks = new Set([byPrefix('11、'), byPrefix('1、')]); // AI 输出要求 + 语法说明
  const kind = String(result.error_kind || '');
  const failed = Array.isArray(result.failed_stages) ? result.failed_stages : [];
  if (/CONTRACT_INVALID|CSS_TOKEN_MISS|EMPTY_SEARCH_RESULT|HTTP_/.test(kind) || !failed.length) {
    for (const n of [byPrefix('4、'), byPrefix('5、'), byPrefix('6、')]) if (n) picks.add(n);
  }
  if (/JS_RUNTIME|WEBJS|JAVA/.test(kind)) {
    for (const n of [byPrefix('3、'), byPrefix('10、')]) if (n) picks.add(n);
  }
  for (const st of failed) {
    const map = { info: '7、', toc: '8、', content: '9、', search: '5、', discovery: '6、' };
    const n = byPrefix(map[st]);
    if (n) picks.add(n);
  }
  return [...picks].filter(Boolean);
}
function buildRuleKnowledgeSection(result) {
  const { sections } = loadRuleKnowledge();
  const names = selectKnowledgeSections(result);
  const chunks = [];
  let total = 0;
  for (const n of names) {
    const body = sections[n] || '';
    if (total + body.length > 7000) continue;
    chunks.push(body);
    total += body.length;
  }
  return {
    text: chunks.length ? ['## 8. Legado JSON 书源规则速查（按当前失败环节精选）', ...chunks].join('\n\n') : '',
    sections: chunks.length ? names : [],
  };
}

function buildPrompt({ source, result, extractNotes = [], scope = 'full', goal = '', includeKnowledge = false }) {
  const effectiveScope = ['compact', 'rules_only', 'full'].includes(scope) ? scope : 'full';
  const safeSource = redactDeep(source);
  const { text: jsonText, truncated: jsonTruncated } = buildJsonSection(safeSource, effectiveScope);

  const sm = result.stage_matrix || {};
  const zh = { search: '搜索', discovery: '发现', info: '详情', toc: '目录', content: '正文' };
  const matrix = ['search', 'discovery', 'info', 'toc', 'content'].map((k) => {
    const c = sm[k] || {};
    return `| ${zh[k]} | ${c.status || '-'} | ${c.error_kind || '-'} | ${c.latency_ms || 0} | ${c.reason || '-'} |`;
  }).join('\n');

  let truncatedItems = jsonTruncated;
  const allSteps = result.steps || [];
  const steps = allSteps.slice(0, BUDGET.maxSteps).map((s) =>
    `- \`${s.field}\`: ${s.status}${s.errorKind ? ' (' + s.errorKind + ')' : ''}${s.hits !== undefined ? ' hits=' + s.hits : ''}${s.value ? ' → ' + String(s.value).slice(0, BUDGET.maxValueChars) : ''}`
  ).join('\n') || '- 无逐环节记录';
  if (allSteps.length > BUDGET.maxSteps) truncatedItems += allSteps.length - BUDGET.maxSteps;

  const allEvents = result.sandbox_events || [];
  const events = allEvents.slice(0, BUDGET.maxEvents).map((e) =>
    `- ${e.phase}: ${e.kind} — ${e.reason || e.message || ''}`
  ).join('\n') || '- 无';
  if (allEvents.length > BUDGET.maxEvents) truncatedItems += allEvents.length - BUDGET.maxEvents;

  const prompt = [
    '# 书源问题求助（请帮我修复这条 Legado/KUreader 书源）',
    '',
    `> 隐私提醒：以下内容已做脱敏（模板版本 ${PROMPT_TEMPLATE_VERSION}，scope=${effectiveScope}），请**不要**在回复中要求我提供个人 Cookie、登录态、GitHub PAT 或任何鉴权凭据；\`[REDACTED]\` 表示原值已省略，不影响规则定位。`,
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
    effectiveScope === 'compact' ? compactContext(result) : '',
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
    effectiveScope === 'compact'
      ? '## 6. 失败环节相关规则 JSON（已脱敏 · 最小集）'
      : '## 6. 书源 JSON（已脱敏）',
    '```json',
    jsonText,
    '```',
    '',
    '## 7. 我想让你做什么',
    buildGoalSection(goal),
    '- 请按「探测当前失败环节 → 立刻给出该环节字段修正 → 说明如何复验」的渐进步骤作答，不要一次性猜测整份规则；',
    '- 请按「搜索 → 发现 → 详情 → 目录 → 正文」逐项说明原因，优先给出声明式（CSS/JSONPath）修复方案；',
    includeKnowledge ? buildRuleKnowledgeSection(result).text : '',
    '- 若必须使用 `@js:` / `<js>`，请说明依赖的客户端环境与可能的登录要求，不要索要任何凭据；',
    '- **返回契约**：只输出可直接替换的字段或 1 条完整书源 JSON，保持 `bookSourceUrl` 与 `bookSourceType` 不变；不得臆造未出现的接口或站点字段；如需登录态请说明客户端环境而非索要凭据；用 ```json 代码块包裹，方便我直接粘贴回工具复验。',
    `- 长度预算：模板 ${PROMPT_TEMPLATE_VERSION}；已截断 ${truncatedItems} 项。`,
  ].filter((x) => x !== '').join('\n');

  const finished = prompt.replace(
    `模板 ${PROMPT_TEMPLATE_VERSION}；已截断 ${truncatedItems} 项。`,
    `模板 ${PROMPT_TEMPLATE_VERSION}；已截断 ${truncatedItems} 项；正文约 ${prompt.length} 字符（估算 ~${Math.ceil(prompt.length / 2)} tokens）。`
  );
  // 出口断言：强凭据与 session=/Cookie: 形态始终阻断，规则内合法 token= 代码放行
  assertNoPlaintextSecrets(finished, { allowRuleTokens: true });
  return finished;
}

module.exports = { buildPrompt, redactDeep, assertNoPlaintextSecrets, PROMPT_TEMPLATE_VERSION, GOAL_TEMPLATES, buildRuleKnowledgeSection, selectKnowledgeSections };
