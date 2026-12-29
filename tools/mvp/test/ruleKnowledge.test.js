'use strict';
/** Phase 2：Legado JSON 规则知识库按失败阶段精选注入 AI prompt */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { buildPrompt, selectKnowledgeSections, assertNoPlaintextSecrets } = require('../src/prompt');
const { createServer } = require('../../web/server');
const { LibraryStore } = require('../../db/store');

const source = {
  bookSourceName: '知识库测试源', bookSourceUrl: 'https://example.com', bookSourceType: 0,
  searchUrl: 'https://example.com/search?q={{key}}',
  ruleSearch: { bookList: '.book', name: 'a@text', bookUrl: 'a@href' },
  ruleBookInfo: { name: '.title@text', tocUrl: 'a@href' },
  ruleToc: { chapterList: '.chapter a', chapterName: 'text', chapterUrl: 'href' },
  ruleContent: { content: '#content@text' },
};

test('规则知识库按失败类型精选章节，并受长度预算约束', () => {
  const css = selectKnowledgeSections({ error_kind: 'CSS_TOKEN_MISS', failed_stages: ['search'] });
  assert.ok(css.some((n) => n.startsWith('5、')), '搜索失败注入搜索章节');
  assert.ok(css.some((n) => n.startsWith('11、')), '始终注入 AI 输出要求');
  const js = selectKnowledgeSections({ error_kind: 'JS_RUNTIME_REQUIRED', failed_stages: ['content'] });
  assert.ok(js.some((n) => n.startsWith('3、')), 'JS 失败注入特殊规则章节');
  assert.ok(js.some((n) => n.startsWith('9、')), '正文失败注入正文章节');
  const p = buildPrompt({ source, result: { error_kind: 'CSS_TOKEN_MISS', failed_stages: ['search'], verdict: 'invalid', disposition: 'REVIEW' }, includeKnowledge: true });
  assert.match(p, /Legado JSON 书源规则速查/);
  assert.match(p, /探测当前失败环节/);
  assert.ok(p.length < 24000, '知识库按章节精选，不把整份 17KB 文档无差别塞入');
  assert.equal(assertNoPlaintextSecrets(p, { allowRuleTokens: true }), true);
  const plain = buildPrompt({ source, result: { verdict: 'invalid' } });
  assert.doesNotMatch(plain, /Legado JSON 书源规则速查/);
});

test('/api/prompt 支持 includeKnowledge=true 按需注入知识章节', async (t) => {
  const store = new LibraryStore(':memory:', { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => web.close(r)); store.close?.(); });
  const port = web.address().port;
  const call = (body) => fetch(`http://127.0.0.1:${port}/api/prompt`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => r.json());
  const on = await call({ source, result: { error_kind: 'PARTIAL_CHAIN', failed_stages: ['toc'] }, includeKnowledge: true });
  assert.equal(on.code, 0);
  assert.ok(on.data.knowledge_sections.length >= 2);
  assert.match(on.data.prompt, /Legado JSON 书源规则速查/);
  const off = await call({ source, result: { error_kind: 'PARTIAL_CHAIN' }, includeKnowledge: false });
  assert.deepEqual(off.data.knowledge_sections, []);
  assert.doesNotMatch(off.data.prompt, /Legado JSON 书源规则速查/);
});
