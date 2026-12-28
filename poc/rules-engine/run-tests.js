'use strict';
/**
 * ku-sources rules engine POC — repeatable functional / security comparison tests.
 * Run: KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js
 */
process.env.KU_ALLOW_PRIVATE = '1';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JvmClient } = require('./node/jvm-client');
const { createMockSite, listen, closeServer } = require('./node/mock-site');
const U = require('./node/test-utils');

const results = [];
async function run(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, elapsedMs: Date.now() - started, detail: detail || null });
    console.log(`PASS  ${name}${detail ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
  } catch (e) {
    results.push({ name, ok: false, elapsedMs: Date.now() - started, error: e && e.stack ? e.stack : String(e) });
    console.log(`FAIL  ${name}: ${e && e.message ? e.message : e}`);
  }
}

const RHINO_UNSUPPORTED = new Set(['class_syntax', 'for_of', 'async_function']);
const NODE_KNOWN_GAPS = new Set(['function_decl_return']);

async function main() {
  const { server, state } = createMockSite();
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;
  const jvm = await new JvmClient({ allowPrivate: true }).start();
  console.log(`JVM ready (startup ${jvm.startupMs}ms, RSS ${jvm.rssKb()} KB)`);

  try {
    // ---------- 1. Declarative rule parity (HTML/CSS) ----------
    await run('declarative: Node Cheerio vs JVM Jsoup 同规则同 HTML 输出一致', async () => {
      const html = U.readFixture('sources', 'css-source.json') && `<!doctype html><html><body>
        <ul class="result-list"><li><a href="/book/1">斗破苍穹-天蚕土豆</a></li><li><a href="/book/2">第二本</a></li></ul>
        <div class="info"><h1>斗破苍穹</h1><a class="toc-link" href="/toc/1">目录</a></div>
        <div id="chapters"><a href="/chapter/1">第一章 陨落的天才</a><a href="/chapter/2">第二章 修习</a></div>
        <div id="content"><p>正文第一段，来自本地 mock 站点。</p><p>正文第二段，用于双引擎对照。</p></div>
        <span data-id="7">属性测试</span></body></html>`;
      const exprs = [
        'class.result-list@tag.li@tag.a@text',
        'class.result-list@tag.li@tag.a@href',
        'id.chapters@tag.a@text',
        'id.chapters@tag.a.0@text',
        'id.chapters@tag.a.-1@text',
        'id.chapters@tag.a!0@text',
        'class.info@tag.h1@text',
        'class.toc-link@href',
        'id.content@html',
        'id.content@text',
        'tag.a.0@text||tag.no-such@text',
        'class.info@tag.h1@text##苍穹##天',
        '@css:div.info h1',
        'text.目录@href',
        'span@data-id',
        'id.chapters@tag.a@textNodes',
      ];
      const details = [];
      const NODE_DECLARATIVE_BUGS = { 'id.chapters@tag.a!0@text': '第二章 修习' };
      for (const expr of exprs) {
        const node = U.nodeEvalRule(expr, html, base + '/');
        const jvmR = await jvm.evalOne(html, expr, { baseUrl: base + '/' });
        const nodeVal = String(node.value || '').trim();
        const jvmVal = String(jvmR.value || '').trim();
        assert.equal(jvmR.needsJs, node.needsJs, `needsJs mismatch for ${expr}`);
        if (!node.needsJs) {
          if (NODE_DECLARATIVE_BUGS[expr] !== undefined) {
            // 现有 Node 引擎 applyOp 排除索引回调参数顺序错误：!0 未生效（JVM 正确排除）。
            assert.equal(jvmVal, NODE_DECLARATIVE_BUGS[expr], `jvm correct value for ${expr}`);
            assert.notEqual(nodeVal, jvmVal, `Node !n 排除应复现已知缺陷: ${expr}`);
            details.push({ expr, node: nodeVal.slice(0, 60), jvm: jvmVal.slice(0, 60), note: 'Node !n 排除缺陷（已记录）' });
          } else {
            assert.equal(jvmVal, nodeVal, `value mismatch for ${expr}: node=${JSON.stringify(nodeVal)} jvm=${JSON.stringify(jvmVal)}`);
            details.push({ expr, node: nodeVal.slice(0, 60), jvm: jvmVal.slice(0, 60) });
          }
        }
      }
      return `${exprs.length} expressions matched`;
    });

    // ---------- 2. JSONPath parity ----------
    await run('jsonpath: Node jsonPath vs JVM Gson JSONPath 同规则同 JSON 输出一致', async () => {
      const searchJson = { code: 0, data: { list: [{ id: 101, title: 'JSON书名' }, { id: 102, title: '第二本' }] } };
      const tocJson = { code: 0, data: { chapters: [{ id: 1, title: 'JSON第一章' }, { id: 2, title: 'JSON第二章' }] } };
      const cases = [
        [searchJson, '$.code'], [searchJson, 'code'], [searchJson, '$.data.list'],
        [searchJson, '$.data.list[0].title'], [searchJson, '$.data.list[*].title'],
        [searchJson, '$..title'], [searchJson, "data.list[1]['id']"],
        [tocJson, '$.data.chapters[*].title'], [tocJson, 'data.chapters[1].id'],
      ];
      const details = [];
      for (const [doc, expr] of cases) {
        const nodeR = U.nodeJsonPath(doc, expr);
        assert.equal(nodeR.ok, true, 'node jsonpath failed: ' + expr);
        const j = await jvm.request({ op: 'eval', html: '', baseUrl: '', json: JSON.stringify(doc), expr });
        const jvmVal = String((j.result && j.result.value) || '');
        const nodeVal = U.asText(nodeR.value);
        assert.equal(jvmVal, nodeVal, `jsonpath mismatch for ${expr}: node=${nodeVal} jvm=${jvmVal}`);
        details.push({ expr, value: nodeVal.slice(0, 70) });
      }
      return `${cases.length} JSONPath expressions matched`;
    });

    // ---------- 3. Real source snippets ----------
    await run('real snippets: 真实书源 JS 片段（AO3/笔趣阁/长佩）双引擎运行结果', async () => {
      const snippets = U.loadJsonFixture('real-snippets.json');
      const details = [];
      for (const s of snippets) {
        const ctx = s.ctx || {};
        const nodeR = await U.nodeRunJs({
          code: s.code, html: s.html || '', baseUrl: ctx.baseUrl || base + '/',
          result: ctx.result || '', key: ctx.key || '我的', timeoutMs: 3000, allowPrivate: true,
        });
        assert.equal(nodeR.ok, true, `Node failed ${s.id}: ${nodeR.errorKind} ${nodeR.events.map((e) => e.reason).join(';')}`);
        const expect = s.expectContains ?? s.expect;
        assert.ok(String(nodeR.value).includes(expect), `Node output expected ${expect}, got ${String(nodeR.value).slice(0, 100)}`);
        const jvmR = await jvm.runJs({
          code: s.code, html: s.html || '', baseUrl: ctx.baseUrl || base + '/',
          result: ctx.result || '', key: ctx.key || '我的', timeoutMs: 3000,
        });
        assert.equal(jvmR.ok, true, `JVM failed ${s.id}: ${jvmR.errorKind} ${jvmR.error || ''}`);
        assert.ok(String(jvmR.value).includes(expect), `JVM output expected ${expect}, got ${String(jvmR.value).slice(0, 100)}`);
        details.push({ id: s.id, node: String(nodeR.value).slice(0, 60), jvm: String(jvmR.value).slice(0, 60) });
      }
      return `${snippets.length} real snippets matched`;
    });

    // ---------- 4. JS feature matrix & jsLib / bindings ----------
    await run('js features: 语法/Java binding/jsLib 双引擎矩阵（Rhino 1.9.3）', async () => {
      const cases = U.loadJsonFixture('js-cases.json');
      const matrix = [];
      for (const c of cases) {
        // 现有 Node 引擎不加载 jsLib；jsLib 用例的 node 列为“现有实现”，另用 nodeShim(手动拼接) 验证补齐成本。
        const nodeR = await U.nodeRunJs({ ...(c.ctx || {}), code: c.code, html: c.html || '', baseUrl: base, timeoutMs: 3000, allowPrivate: true });
        const nodeShimR = c.jsLib ? await U.nodeRunJs({ ...(c.ctx || {}), code: c.code, jsLib: c.jsLib, html: c.html || '', baseUrl: base, timeoutMs: 3000, allowPrivate: true }) : null;
        const jvmR = await jvm.runJs({
          ...(c.ctx || {}), code: c.code, jsLib: c.jsLib || '', html: c.html || '', baseUrl: base,
          key: '', timeoutMs: 3000, maxRequests: 8,
        });
        const row = {
          id: c.id,
          node: nodeR.ok ? 'ok' : `fail:${nodeR.errorKind}`,
          nodeValue: nodeR.ok ? String(nodeR.value) : '',
          jvm: jvmR.ok ? 'ok' : `fail:${jvmR.errorKind}`,
          jvmValue: jvmR.ok ? String(jvmR.value) : '',
          nodeError: nodeR.ok ? '' : (nodeR.events || []).map((e) => e.reason).filter(Boolean).join(';').slice(0, 160),
          jvmError: jvmR.ok ? '' : String(jvmR.error || '').slice(0, 160),
        };
        matrix.push(row);
        row.nodeShim = nodeShimR ? (nodeShimR.ok ? `ok:${nodeShimR.value}` : `fail:${nodeShimR.errorKind}`) : undefined;
        if (c.id === 'js_lib_function') {
          // 现有 Node 引擎不加载 jsLib；手动拼接 jsLib 仍受 function-decl-return 包装缺陷影响；JVM 原生支持。
          assert.equal(nodeR.ok, false, '现有 Node 引擎尚未实现 jsLib 自动加载');
          assert.equal(jvmR.ok, true, 'JVM jsLib 应可用');
          assert.equal(String(jvmR.value), c.expect);
          continue;
        }
        if (NODE_KNOWN_GAPS.has(c.id)) {
          assert.ok(!(nodeR.ok && String(nodeR.value) === c.expect), `Node 已知缺陷 ${c.id} 本次不应通过`);
          assert.equal(jvmR.ok, true, `JVM failed ${c.id}: ${row.jvmError}`);
          assert.equal(String(jvmR.value), c.expect);
          continue;
        }
        if (RHINO_UNSUPPORTED.has(c.id)) {
          assert.equal(nodeR.ok, true, `Node 应支持 ${c.id}`);
          assert.equal(String(nodeR.value), c.expect, `Node value for ${c.id}`);
          assert.equal(jvmR.ok, false, `Rhino 1.9.3 预期不支持 ${c.id}`);
          continue;
        }
        assert.equal(nodeR.ok, true, `Node failed ${c.id}: ${row.nodeError}`);
        assert.equal(jvmR.ok, true, `JVM failed ${c.id}: ${row.jvmError}`);
        assert.equal(String(nodeR.value), c.expect, `Node value for ${c.id}`);
        assert.equal(String(jvmR.value), c.expect, `JVM value for ${c.id}`);
        assert.equal(String(jvmR.value), String(nodeR.value), `parity for ${c.id}`);
      }
      return matrix;
    });

    // ---------- 5. Variables / cross-stage state ----------
    await run('variables: java.put/java.get 跨调用变量传递（Node sharedVars vs JVM vars）', async () => {
      const shared = {};
      const n1 = await U.nodeRunJs({ code: "java.put('probeKey','我的'); result='set';", timeoutMs: 3000, sharedVars: shared, allowPrivate: true });
      const n2 = await U.nodeRunJs({ code: "result = java.get('probeKey') + '-second';", timeoutMs: 3000, sharedVars: shared, allowPrivate: true });
      assert.equal(n1.ok, true);
      assert.equal(n2.ok, true);
      assert.equal(n2.value, '我的-second');
      assert.equal(shared.probeKey, '我的');
      const j1 = await jvm.runJs({ code: "java.put('probeKey','我的'); result='set';", timeoutMs: 3000 });
      assert.equal(j1.ok, true);
      const j2 = await jvm.runJs({ code: "result = java.get('probeKey') + '-second';", vars: j1.vars || {}, timeoutMs: 3000 });
      assert.equal(j2.ok, true);
      assert.equal(j2.value, '我的-second');
      assert.equal((j1.vars || {}).probeKey, '我的');
      return { node: n2.value, jvm: j2.value };
    });

    // ---------- 6. Production Node checkSource end-to-end (3 fixture sources) ----------
    await run('node checkSource: CSS / JSON / 复杂 JS 样例源均四端通过', async () => {
      const out = {};
      for (const [name, file, probe] of [['css', 'css-source.json', false], ['json', 'json-source.json', false], ['js', 'js-source.json', true]]) {
        const src = U.loadSourceTemplate(file, base);
        const r = await U.checkSource(src, { timeoutMs: 3000, scriptProbe: probe });
        assert.equal(r.verdict, 'valid', `${name} verdict=${r.verdict} groups=${r.kuyue_groups.join(',')}`);
        assert.equal(r.disposition, 'ENABLE', `${name} disposition=${r.disposition}`);
        assert.equal(r.all_four_pass, true, `${name} all_four_pass=false stages=${JSON.stringify(r.stage_matrix)}`);
        out[name] = {
          verdict: r.verdict, disposition: r.disposition, all_four_pass: r.all_four_pass,
          groups: r.kuyue_groups,
          contentProbe: name === 'js' ? (r.sandbox_events || []).filter((e) => e.phase === 'CONTENT' && e.kind === 'script_probe').map((e) => e.output) : undefined,
        };
        if (name === 'js') {
          assert.ok((r.sandbox_events || []).some((e) => e.phase === 'CONTENT' && e.kind === 'script_probe' && /JS\[我的\]/.test(e.output || '')),
            'JS 样例正文应看到跨阶段变量 probeKey=我的');
          assert.ok((r.sandbox_events || []).some((e) => e.kind === 'sandbox_compat'),
            '审计记录：checkSource 注入 syncHttp 后脚本实测走同进程 compat 路径');
          out[name].isolation = 'sandbox_compat (in-process vm, see audit)';
        }
      }
      return out;
    });

    // ---------- 7. JVM multi-stage E2E with network via Node bridge ----------
    await run('JVM multi-stage: CSS 样例 搜索→详情→目录→正文（java.ajax 经 Node 安全层）', async () => {
      const src = U.loadSourceTemplate('css-source.json', base);
      const jvmFetch = async (url) => {
        const r = await jvm.runJs({ code: 'result = java.ajax(baseUrl);', baseUrl: url, timeoutMs: 6000 });
        assert.equal(r.ok, true, `JVM fetch failed ${url}: ${r.errorKind} ${r.error || ''}`);
        return r.value;
      };
      const searchHtml = await jvmFetch(base + '/search?q=' + encodeURIComponent('我的'));
      assert.ok(searchHtml.includes('result-list'));
      const selExpr = src.ruleSearch.bookList;
      let nodeSel = U.selectElements(selExpr, searchHtml, base + '/');
      assert.equal(nodeSel.hits, 2);
      const rowHtml = U.rowHtmlFrom(selExpr, searchHtml, base + '/', 0);
      const nameNode = U.nodeEvalRule(src.ruleSearch.name, rowHtml, base + '/').value.trim();
      const nameJvm = (await jvm.evalOne(rowHtml, src.ruleSearch.name, { baseUrl: base + '/' })).value.trim();
      assert.equal(nameNode, '斗破苍穹-天蚕土豆');
      assert.equal(nameJvm, nameNode);
      const hrefNode = U.nodeEvalRule(src.ruleSearch.bookUrl, rowHtml, base + '/').value.trim();
      const hrefJvm = (await jvm.evalOne(rowHtml, src.ruleSearch.bookUrl, { baseUrl: base + '/' })).value.trim();
      assert.equal(hrefJvm, hrefNode);
      const bookUrl = new URL(hrefJvm, base + '/').toString();
      assert.equal(bookUrl, base + '/book/1');
      const detailHtml = await jvmFetch(bookUrl);
      const infoNode = U.nodeEvalRule(src.ruleBookInfo.name, detailHtml, bookUrl).value.trim();
      const infoJvm = (await jvm.evalOne(detailHtml, src.ruleBookInfo.name, { baseUrl: bookUrl })).value.trim();
      assert.equal(infoNode, '斗破苍穹');
      assert.equal(infoJvm, infoNode);
      const tocHrefNode = U.nodeEvalRule(src.ruleBookInfo.tocUrl, detailHtml, bookUrl).value.trim();
      const tocHrefJvm = (await jvm.evalOne(detailHtml, src.ruleBookInfo.tocUrl, { baseUrl: bookUrl })).value.trim();
      assert.equal(tocHrefJvm, tocHrefNode);
      const tocUrl = new URL(tocHrefJvm, bookUrl).toString();
      const tocHtml = await jvmFetch(tocUrl);
      const chaptersNode = U.nodeEvalRule(src.ruleToc.chapterList, tocHtml, tocUrl).value.trim();
      const chaptersJvm = (await jvm.evalOne(tocHtml, src.ruleToc.chapterList, { baseUrl: tocUrl })).value.trim();
      assert.equal(chaptersNode, '第一章 陨落的天才\n第二章 修习');
      assert.equal(chaptersJvm, chaptersNode);
      const firstRow = U.rowHtmlFrom(src.ruleToc.chapterList, tocHtml, tocUrl, 0);
      const chHrefNode = U.nodeEvalRule(src.ruleToc.chapterUrl, firstRow, tocUrl).value.trim();
      const chHrefJvm = (await jvm.evalOne(firstRow, src.ruleToc.chapterUrl, { baseUrl: tocUrl })).value.trim();
      assert.equal(chHrefJvm, chHrefNode);
      const chapterUrl = new URL(chHrefJvm, tocUrl).toString();
      const chapterHtml = await jvmFetch(chapterUrl);
      const contentNode = U.nodeEvalRule(src.ruleContent.content, chapterHtml, chapterUrl).value.trim();
      const contentJvm = (await jvm.evalOne(chapterHtml, src.ruleContent.content, { baseUrl: chapterUrl })).value.trim();
      assert.equal(contentNode, contentJvm);
      assert.ok(contentNode.includes('正文第一段'));
      return { name: nameJvm, info: infoJvm, chapters: chaptersJvm.replace('\n', ' | '), contentLen: contentJvm.length, networkViaNode: jvm.networkEvents.length };
    });

    await run('JVM multi-stage: JS 样例变量传递、脚本取址与正文 JS（与 Node 结果一致）', async () => {
      const src = U.loadSourceTemplate('js-source.json', base);
      const jvmFetch = async (url) => {
        const r = await jvm.runJs({ code: 'result = java.ajax(baseUrl);', baseUrl: url, timeoutMs: 6000 });
        assert.equal(r.ok, true, `JVM fetch failed ${url}: ${r.errorKind} ${r.error || ''}`);
        return r.value;
      };
      // Stage 1: search inline script sets java variable; Node sharedVars path
      const inline = U.extractInlineJs(src.searchUrl);
      assert.ok(inline && inline.includes('probeKey'));
      const shared = {};
      const nodeInline = await U.nodeRunJs({ code: inline, key: '我的', timeoutMs: 3000, sharedVars: shared, allowPrivate: true });
      assert.equal(nodeInline.ok, true);
      const jvmInline = await jvm.runJs({ code: inline, key: '我的', timeoutMs: 3000 });
      assert.equal(jvmInline.ok, true);
      const vars = jvmInline.vars || {};
      assert.equal(vars.probeKey, '我的');
      assert.equal(shared.probeKey, '我的');
      const searchHtml = await jvmFetch(base + '/search?q=' + encodeURIComponent('我的'));
      const rowHtml = U.rowHtmlFrom(src.ruleSearch.bookList, searchHtml, base + '/', 0);
      // Stage 2: JS field rules (name/bookUrl)
      const nodeName = await U.nodeRunJs({ code: U.extractJs(src.ruleSearch.name), html: rowHtml, baseUrl: base + '/', sharedVars: shared, timeoutMs: 3000, allowPrivate: true });
      const jvmName = await jvm.runJs({ code: U.extractJs(src.ruleSearch.name), html: rowHtml, baseUrl: base + '/', vars, timeoutMs: 3000 });
      assert.equal(nodeName.ok, true);
      assert.equal(jvmName.ok, true);
      assert.equal(nodeName.value, '斗破苍穹·天蚕土豆');
      assert.equal(jvmName.value, nodeName.value);
      const baseForField = base;
      const bookUrlPrior = U.nodeEvalRule('tag.a@href', rowHtml, base + '/').value.trim();
      const nodeUrl = await U.nodeRunJs({ code: `'${baseForField}' + result`, result: bookUrlPrior, html: rowHtml, baseUrl: base + '/', sharedVars: shared, timeoutMs: 3000, allowPrivate: true });
      const jvmUrl = await jvm.runJs({ code: `'${baseForField}' + result`, result: bookUrlPrior, html: rowHtml, baseUrl: base + '/', vars: (await jvm.runJs({ code: inline, key: '我的', timeoutMs: 3000 })).vars || vars, timeoutMs: 3000 });
      assert.equal(nodeUrl.value, base + '/book/1');
      assert.equal(jvmUrl.value, nodeUrl.value);
      // Stage detail: tocUrl JS
      const detailHtml = await jvmFetch(base + '/book/1');
      const tocCode = U.extractJs(src.ruleBookInfo.tocUrl);
      const nodeToc = await U.nodeRunJs({ code: tocCode, html: detailHtml, baseUrl: base + '/book/1', sharedVars: shared, timeoutMs: 3000, allowPrivate: true });
      const jvmToc = await jvm.runJs({ code: tocCode, html: detailHtml, baseUrl: base + '/book/1', vars, timeoutMs: 3000 });
      assert.equal(nodeToc.ok, true);
      assert.equal(jvmToc.ok, true);
      assert.equal(jvmToc.value, base + '/toc/1');
      assert.equal(jvmToc.value, nodeToc.value);
      // Stage content JS reads cross-stage variable
      const chapterHtml = await jvmFetch(base + '/chapter/1');
      const contentCode = U.extractJs(src.ruleContent.content);
      const nodeContent = await U.nodeRunJs({ code: contentCode, html: chapterHtml, baseUrl: base + '/chapter/1', sharedVars: shared, timeoutMs: 3000, allowPrivate: true });
      const jvmContent = await jvm.runJs({ code: contentCode, html: chapterHtml, baseUrl: base + '/chapter/1', vars, timeoutMs: 3000 });
      assert.equal(nodeContent.ok, true);
      assert.equal(jvmContent.ok, true);
      assert.equal(jvmContent.value, nodeContent.value);
      assert.ok(jvmContent.value.startsWith('JS[我的]:'));
      assert.ok(jvmContent.value.includes('正文第一段'));
      return { name: jvmName.value, tocUrl: jvmToc.value, content: jvmContent.value.slice(0, 60) };
    });

    // ---------- 8. Security: JVM Java access blocked / network policy inherited from Node ----------
    await run('security: Rhino 禁用 Java 类访问，仅允许显式桥接对象', async () => {
      const cases = [
        ["try { var C = Packages.java.lang.Runtime; result = 'LEAK'; } catch(e) { result = 'BLOCKED'; }", 'BLOCKED'],
        ["try { var C = Packages.org.mozilla.javascript.Context; result = 'LEAK'; } catch(e) { result = 'BLOCKED'; }", 'BLOCKED'],
        ["try { var x = new java.net.URL('http://127.0.0.1/'); result = 'LEAK'; } catch(e) { result = 'BLOCKED'; }", 'BLOCKED'],
        ["result = 'types:' + typeof Packages + ',' + typeof JavaAdapter + ',' + typeof importClass + ',' + typeof loadClass;", 'types:undefined,undefined,undefined,undefined'],
        ["try { var x = java.log.getClass(); result = 'LEAK'; } catch(e) { result = 'BLOCKED'; }", 'BLOCKED'],
      ];
      const out = [];
      for (const [code, expected] of cases) {
        const r = await jvm.runJs({ code, timeoutMs: 1000 });
        assert.equal(r.ok, true, `jvm run failed: ${r.errorKind} ${r.error}`);
        assert.equal(r.value, expected, `unexpected for ${code}: ${r.value}`);
        out.push({ expected, ok: r.value === expected });
      }
      // Ensure real Java classes are not exposed via constructor escape on bridge functions.
      const escape = await jvm.runJs({ code: "try { var p = java.log.constructor('return process')(); result = 'LEAK:' + p; } catch(e) { result = 'BLOCKED'; }", timeoutMs: 1000 });
      assert.equal(escape.ok, true);
      assert.ok(/BLOCKED|TypeError/.test(escape.value) || escape.value === '', 'bridge constructor escape should not reach host process');
      return out;
    });

    await run('security: JVM java.ajax 复用 Node urlGuard（元数据/回环默认拒绝、响应体 2MiB 上限）', async () => {
      // Node direct baseline
      let nodeMetaErr = null;
      try { await U.httpRequest('http://169.254.169.254/latest/meta-data/', { allowPrivate: false, timeoutMs: 1000 }); }
      catch (e) { nodeMetaErr = e.message || String(e); }
      assert.ok(nodeMetaErr && /元数据/.test(nodeMetaErr), 'Node urlGuard should block metadata');
      // JVM via bridge with allowPrivate=false: even if script asks allowPrivate option, Node refuses
      jvm.allowPrivate = false;
      try {
        const metaRes = await jvm.runJs({
          code: "try { var b = java.ajax('http://169.254.169.254/latest/meta-data/'); result='LEAK:' + b; } catch(e) { result='BLOCKED'; }",
          timeoutMs: 3000,
        });
        assert.equal(metaRes.ok, true, `jvm meta test unexpected: ${metaRes.errorKind} ${metaRes.error}`);
        assert.equal(metaRes.value, 'BLOCKED');
        const metaEv = jvm.networkEvents[jvm.networkEvents.length - 1];
        assert.ok(metaEv && metaEv.ok === false && /元数据/.test(metaEv.error || ''), 'JVM bridge error should come from urlGuard: ' + JSON.stringify(metaEv));
        const loopRes = await jvm.runJs({
          code: `try { var b = java.ajax('${base}/echo?x=1', {allowPrivate:true}); result='LEAK:' + b; } catch(e) { result='BLOCKED'; }`,
          timeoutMs: 3000,
        });
        assert.equal(loopRes.ok, true);
        assert.equal(loopRes.value, 'BLOCKED', '脚本传入 allowPrivate 选项不得绕过 Node 策略');
        const loopEv = jvm.networkEvents[jvm.networkEvents.length - 1];
        assert.ok(loopEv && loopEv.ok === false, 'loopback should be blocked when Node client allowPrivate=false');
      } finally {
        jvm.allowPrivate = true;
      }
      // Body limit: 3 MiB endpoint truncated to 2 MiB by existing Node fetch layer
      const directBig = await U.httpRequest(base + '/big', { allowPrivate: true, timeoutMs: 5000 });
      assert.equal(directBig.bytes, U.MAX_BYTES);
      assert.equal(Buffer.byteLength(directBig.body, 'utf-8'), U.MAX_BYTES);
      const bigRes = await jvm.runJs({ code: `result = java.ajax('${base}/big');`, timeoutMs: 8000, maxRequests: 2 });
      assert.equal(bigRes.ok, true, `jvm big fetch failed: ${bigRes.errorKind} ${bigRes.error}`);
      assert.equal(bigRes.value.length, U.MAX_BYTES);
      return { metadataError: metaMeta(nodeMetaErr), bodyBytes: bigRes.value.length };
    });

    // ---------- 9. Timeout / request limit ----------
    await run('limits: 超时与网络请求次数上限（Node 隔离进程 vs Rhino 指令观察器）', async () => {
      const nodeT = await U.nodeRunJs({ code: 'while(true){}', timeoutMs: 1000, allowPrivate: true });
      assert.equal(nodeT.ok, false);
      assert.equal(nodeT.errorKind, 'JS_SANDBOX_TIMEOUT');
      assert.ok(nodeT.elapsedMs < 5000, 'node timeout elapsed=' + nodeT.elapsedMs);
      const jvmT = await jvm.runJs({ code: 'while(true){}', timeoutMs: 300 });
      assert.equal(jvmT.ok, false);
      assert.equal(jvmT.errorKind, 'JS_SANDBOX_TIMEOUT');
      assert.ok(jvmT.elapsedMs < 2000, 'jvm timeout elapsed=' + jvmT.elapsedMs);
      // request limit
      const nodeL = await U.nodeRunJs({
        code: `for (var i=0;i<6;i++) java.ajax('${base}/echo?i='+i); result='done';`,
        baseUrl: base, timeoutMs: 5000, maxRequests: 2, allowPrivate: true,
      });
      assert.equal(nodeL.ok, false);
      assert.equal(nodeL.errorKind, 'JS_PROBE_REQUEST_LIMIT');
      const beforeEvents = jvm.networkEvents.length;
      const jvmL = await jvm.runJs({
        code: `for (var i=0;i<6;i++) java.ajax('${base}/echo?i='+i); result='done';`,
        baseUrl: base, timeoutMs: 5000, maxRequests: 2,
      });
      assert.equal(jvmL.ok, false);
      assert.equal(jvmL.errorKind, 'JS_PROBE_REQUEST_LIMIT');
      const reqCount = jvm.networkEvents.length - beforeEvents;
      assert.equal(reqCount, 2, 'JVM bridge 应只发出 2 次请求');
      return { nodeTimeoutMs: nodeT.elapsedMs, jvmTimeoutMs: jvmT.elapsedMs, bridgeRequests: reqCount };
    });

    await run('audit note: 默认只读沙箱 vs 脚本实测 checkSource compat 路径', async () => {
      // 默认模式（scriptProbe=false）走独立低权限子进程；checkSource(scriptProbe=true) 注入 syncHttp 后走同进程 compat。
      const def = await U.runJsAsync("result = 'default-isolated';", { html: '', baseUrl: '', result: '' });
      assert.equal(def.ok, true);
      assert.ok((def.events || []).some((e) => e.kind === 'sandbox_compat') === false, '默认模式应使用独立进程隔离');
      return { defaultIsolation: def.isolation ? { isolated: def.isolation.isolated, degraded: def.isolation.degraded } : null };
    });

    function metaMeta(s) { return String(s || '').slice(0, 120); }
  } finally {
    jvm.close();
    await closeServer(server);
  }

  const failed = results.filter((r) => !r.ok);
  const summary = {
    timestamp: new Date().toISOString(),
    node: process.version,
    java: jvm.javaVersion || 'unknown',
    rhino: '1.9.3',
    jvmStartupMs: jvm.startupMs,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    results,
  };
  const outDir = path.resolve(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'test-results.json'), JSON.stringify(summary, null, 2));
  console.log(`\nSummary: ${summary.passed}/${summary.total} passed${failed.length ? ', ' + failed.length + ' failed' : ''}`);
  if (failed.length) {
    for (const f of failed) console.log('\n--- FAIL ' + f.name + ' ---\n' + f.error);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
