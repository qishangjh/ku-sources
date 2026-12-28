'use strict';
/**
 * P2-8 隔离调度性能对照（仅本地 127.0.0.1 mock 站点，不访问外网）。
 * 用法：node tools/mvp/test/bench-isolation.js [out.json]
 */
process.env.KU_ALLOW_PRIVATE = '1';
const http = require('node:http');
const fs = require('node:fs');
const { runJsAsync, makeSyncHttp } = require('../src/jsSandbox');
const { runJsCore } = require('../src/jsRuntimeCore');
const { checkSource } = require('../src/check');

function stats(arr) {
  const xs = [...arr].sort((a, b) => a - b);
  const q = (p) => xs[Math.min(xs.length - 1, Math.floor((xs.length - 1) * p))];
  return { count: xs.length, min: xs[0], median: q(0.5), p95: q(0.95), max: xs[xs.length - 1] };
}
async function measure(n, fn) {
  const times = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const r = await fn(i);
    times.push(performance.now() - t0);
    if (r && r.ok === false && !r.__expectedFail) throw new Error('benchmark call failed: ' + (r.errorKind || 'unknown'));
  }
  return stats(times);
}

async function main() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (u.pathname === '/api') return res.end('{"ok":true}');
    const q = decodeURIComponent(u.searchParams.get('q') || '');
    res.end('<html><body><ul class="result-list"><li><a href="/b/1">书·' + q + '</a></li></ul></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const out = {
    at: new Date().toISOString(),
    env: { node: process.version, platform: process.platform, arch: process.arch, cwdAccessibleByNobody: true },
    scenarios: {},
  };
  try {
    // 同进程 runJsCore（仅作对照，不作为生产执行路径）
    out.scenarios.in_process_readonly = await measure(20, () => {
      const r = runJsCore('result = java.getString("h1@text");', { html: '<h1>hi</h1>', baseUrl: base });
      return { ok: r.ok };
    });
    out.scenarios.in_process_probe = await measure(20, () => {
      const r = runJsCore('result = "x";', { scriptProbe: true, html: '', baseUrl: base, syncHttp: makeSyncHttp() });
      return { ok: r.ok };
    });
    // 生产隔离进程（P0-4 后所有不可信脚本的唯一路径）
    out.scenarios.isolated_readonly = await measure(20, () =>
      runJsAsync('result = java.getString("h1@text");', { scriptProbe: false, html: '<h1>hi</h1>', baseUrl: base }));
    out.scenarios.isolated_probe = await measure(20, () =>
      runJsAsync('result = "x";', { scriptProbe: true, html: '', baseUrl: base }));
    for (const n of [1, 3, 5]) {
      out.scenarios['isolated_probe_ajax_' + n] = await measure(10, () =>
        runJsAsync(`for(let i=0;i<${n};i++) java.ajax("${base}/api"); result="ok";`,
          { scriptProbe: true, html: '', baseUrl: base, allowPrivate: true }));
    }
    const src = {
      bookSourceName: 'bench', bookSourceUrl: base, bookSourceType: 0,
      searchUrl: base + '/search?q={{key}}',
      ruleSearch: { bookList: 'class.result-list@tag.li', name: 'tag.a@text', bookUrl: 'tag.a@href' },
      ruleBookInfo: { name: 'tag.a@text' }, ruleToc: { chapterList: 'a' }, ruleContent: { content: 'div' },
    };
    out.scenarios.checkSource_20 = await measure(20, () => checkSource(src, { timeoutMs: 3000, allowPrivate: true }));
  } finally {
    await new Promise((r) => server.close(r));
  }
  const target = process.argv[2] || '/tmp/ku-sources-bench.json';
  fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n', 'utf-8');
  console.log(JSON.stringify(out.scenarios, null, 2));
  console.log('saved:', target);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
