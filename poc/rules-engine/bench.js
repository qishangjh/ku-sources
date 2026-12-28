'use strict';
/**
 * 规则引擎双路线 POC 性能基准（本机实测，结果写入 results/benchmark-results.json）。
 * 运行：node poc/rules-engine/bench.js
 *
 * 测量口径：
 *  - Node 脚本默认路径：runJsAsync(scriptProbe=false) → 每次调用启动 independent nobody 子进程（冷启动开销计入每次调用）
 *  - Node 同进程兼容路径：runJsCore(probe=false) 仅作 JS 执行基准参考，不是默认隔离路径
 *  - Node 声明式：evaluateRule 每次调用（含 Cheerio 解析）
 *  - JVM：JvmClient 常驻进程；冷启动 = spawn 到收到 ready；热执行 = NDJSON 往返（含 Jsoup 解析/脚本执行）
 * 所有耗时均为 wall-clock ms；不伪造/不剔除慢样本，同时输出 min/median/p95/max。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { JvmClient } = require('./node/jvm-client');

const nowMs = () => Number(process.hrtime.bigint()) / 1e6;
const { runJsCore, normalizeScriptSyntax } = require('../../tools/mvp/src/jsRuntimeCore');
const { runJsAsync } = require('../../tools/mvp/src/jsSandbox');
const { evaluateRule } = require('../../tools/mvp/src/rules');
const U = require('./node/test-utils');

function round(n, d = 3) {
  if (n === null || n === undefined || Number.isNaN(n)) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
function stats(values) {
  const arr = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!arr.length) return { n: 0, min: null, median: null, p95: null, max: null, mean: null };
  const sum = arr.reduce((a, b) => a + b, 0);
  const at = (p) => arr[Math.min(arr.length - 1, Math.max(0, Math.ceil(arr.length * p) - 1))];
  return {
    n: arr.length,
    min: round(arr[0]),
    median: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(arr[arr.length - 1]),
    mean: round(sum / arr.length),
  };
}
function compileAnyNode(code) {
  const normalized = normalizeScriptSyntax(code);
  for (const src of [normalized, `(${normalized})`, `(function(){\n${normalized}\n})`]) {
    try { new (require('node:vm').Script)(src); return true; } catch (_) { /* next */ }
  }
  return false;
}

const SAMPLE_HTML = `<!doctype html><html><body>
  <ul class="result-list"><li><a href="/book/1">斗破苍穹-天蚕土豆</a></li><li><a href="/book/2">第二本</a></li></ul>
  <div class="info"><h1>斗破苍穹</h1><a class="toc-link" href="/toc/1">目录</a></div>
  <div id="chapters"><a href="/chapter/1">第一章 陨落的天才</a><a href="/chapter/2">第二章 修习</a></div>
  <div id="content"><p>正文第一段，来自本地 mock 站点。</p><p>正文第二段，用于双引擎对照。</p></div>
</body></html>`;
const SAMPLE_EXPR = 'class.info@tag.h1@text';
const SIMPLE_JS = 'result = 1 + 1;';
const SELECTOR_JS = "result = java.getString('class.info@tag.h1@text');";

async function measureNodeIsolated(samples = 12) {
  const times = [];
  let lastValue = null;
  let allOk = true;
  for (let i = 0; i < samples; i++) {
    const t = nowMs();
    const r = await runJsAsync(SIMPLE_JS, { timeoutMs: 3000 });
    times.push(nowMs() - t);
    if (!r.ok) allOk = false;
    lastValue = r.value;
  }
  return { samples, allOk, lastValue, ms: stats(times) };
}

function measureNodeIsolatedPeakRss() {
  if (!fs.existsSync('/usr/bin/time')) return { available: false };
  const root = path.resolve(__dirname, '..', '..');
  const script = `
    const { runJsAsync } = require(${JSON.stringify(path.join(root, 'tools/mvp/src/jsSandbox.js'))});
    (async () => {
      const r = await runJsAsync('result = 1 + 1;', { timeoutMs: 3000 });
      if (!r.ok || r.value !== '2') process.exit(2);
    })().catch(() => process.exit(3));
  `;
  const r = spawnSync('/usr/bin/time', ['-v', process.execPath, '-e', script], {
    cwd: root, env: process.env, encoding: 'utf-8', timeout: 30000,
  });
  const m = String(r.stderr || '').match(/Maximum resident set size \(kbytes\):\s*(\d+)/);
  return { available: true, exitCode: r.status, maxRssKb: m ? Number(m[1]) : null };
}

function measureNodeInProcessCore(samples = 100) {
  const times = [];
  let allOk = true;
  for (let i = 0; i < samples; i++) {
    const t = nowMs();
    const r = runJsCore(SIMPLE_JS, {});
    times.push(nowMs() - t);
    if (!r.ok) allOk = false;
  }
  return { samples, allOk, ms: stats(times) };
}

async function measureJvmColdStarts(samples = 5) {
  const startup = [];
  const rss = [];
  let versions = null;
  for (let i = 0; i < samples; i++) {
    const c = new JvmClient({ allowPrivate: false });
    const t = nowMs();
    await c.start();
    startup.push(nowMs() - t);
    const r = c.rssKb();
    if (r !== null) rss.push(r);
    versions = { java: c.javaVersion, startupMsReported: c.startupMs };
    c.close();
    await new Promise((res) => setTimeout(res, 80));
  }
  return { samples, startupMs: stats(startup), rssAtReadyKb: stats(rss), versions };
}

async function measureJvmWarm() {
  const jvm = await new JvmClient({ allowPrivate: false }).start();
  try {
    const rssReadyKb = jvm.rssKb();
    // warm-up 5 次，不计入统计
    for (let i = 0; i < 5; i++) await jvm.runJs({ code: SIMPLE_JS, timeoutMs: 3000 });

    const jsTimes = [];
    let jsAllOk = true;
    for (let i = 0; i < 40; i++) {
      const t = nowMs();
      const r = await jvm.runJs({ code: SIMPLE_JS, timeoutMs: 3000 });
      jsTimes.push(nowMs() - t);
      if (!r.ok || String(r.value) !== '2') jsAllOk = false;
    }
    const rssAfterJsKb = jvm.rssKb();

    const selectorTimes = [];
    let selectorAllOk = true;
    let selectorValue = null;
    for (let i = 0; i < 25; i++) {
      const t = nowMs();
      const r = await jvm.runJs({ code: SELECTOR_JS, html: SAMPLE_HTML, baseUrl: 'http://127.0.0.1/', timeoutMs: 3000 });
      selectorTimes.push(nowMs() - t);
      if (!r.ok || String(r.value) !== '斗破苍穹') selectorAllOk = false;
      selectorValue = r.value;
    }
    const rssAfterSelectorKb = jvm.rssKb();
    return {
      rssReadyKb,
      rssAfterJsKb,
      rssAfterSelectorKb,
      js: { samples: 40, allOk: jsAllOk, ms: stats(jsTimes) },
      jsSelector: { samples: 25, allOk: selectorAllOk, value: selectorValue, ms: stats(selectorTimes) },
    };
  } finally {
    jvm.close();
  }
}

async function measureDeclarative(iterations = 150) {
  const nodeTimes = [];
  let nodeOk = true;
  for (let i = 0; i < iterations; i++) {
    const t = nowMs();
    const r = evaluateRule(SAMPLE_EXPR, SAMPLE_HTML, 'http://127.0.0.1/');
    nodeTimes.push(nowMs() - t);
    if (String(r.value).trim() !== '斗破苍穹') nodeOk = false;
  }
  const jvm = await new JvmClient({ allowPrivate: false }).start();
  let jvmTimes = [];
  let jvmOk = true;
  try {
    for (let i = 0; i < 5; i++) await jvm.evalOne(SAMPLE_HTML, SAMPLE_EXPR, { baseUrl: 'http://127.0.0.1/' });
    for (let i = 0; i < iterations; i++) {
      const t = nowMs();
      const r = await jvm.evalOne(SAMPLE_HTML, SAMPLE_EXPR, { baseUrl: 'http://127.0.0.1/' });
      jvmTimes.push(nowMs() - t);
      if (!r || String(r.value).trim() !== '斗破苍穹') jvmOk = false;
    }
  } finally {
    jvm.close();
  }
  return {
    expr: SAMPLE_EXPR,
    iterations,
    node: { ok: nodeOk, ms: stats(nodeTimes) },
    jvm: { ok: jvmOk, includesIpcAndJsoupParse: true, ms: stats(jvmTimes) },
  };
}

async function measureBatchCompile(rounds = 10) {
  const cases = U.loadJsonFixture('js-cases.json');
  const items = [];
  for (let r = 0; r < rounds; r++) {
    for (const c of cases) items.push({ key: `${c.id}#${r}`, code: c.code });
  }
  const nodeTimes = [];
  let nodeOkCount = 0;
  for (const item of items) {
    const t = nowMs();
    if (compileAnyNode(item.code)) nodeOkCount++;
    nodeTimes.push(nowMs() - t);
  }
  const jvm = await new JvmClient({ allowPrivate: false }).start();
  let jvmRes = [];
  let jvmElapsed = null;
  try {
    await jvm.parseBatch(items.slice(0, 10)); // 预热
    const t = nowMs();
    jvmRes = await jvm.parseBatch(items);
    jvmElapsed = nowMs() - t;
  } finally {
    jvm.close();
  }
  const nodeTotal = nodeTimes.reduce((a, b) => a + b, 0);
  return {
    items: items.length,
    node: { okCount: nodeOkCount, totalMs: round(nodeTotal), perItemMs: stats(nodeTimes) },
    jvm: { okCount: jvmRes.filter((r) => r.ok).length, totalMs: round(jvmElapsed), perItemMeanMs: round(jvmElapsed / items.length) },
    note: '编译期语料统计，不执行脚本；JVM 通过 NDJSON parseBatch 批量处理',
  };
}

async function main() {
  const out = {
    timestamp: new Date().toISOString(),
    environment: {
      node: process.version,
      java: null,
      platform: process.platform,
      arch: process.arch,
      kernel: os.release(),
      cpuModel: (os.cpus()[0] || {}).model || 'unknown',
      cpuCount: os.cpus().length,
      totalMemMiB: round(os.totalmem() / 1024 / 1024, 0),
      note: '容器/虚拟化环境，单次运行数据；不同机器绝对值会变化，重点看量级与相对差异',
    },
  };
  console.log('1/5 Node 隔离进程单次脚本调用...');
  out.nodeIsolatedScript = await measureNodeIsolated();
  out.nodeIsolatedPeakRss = measureNodeIsolatedPeakRss();
  out.nodeHostRssKb = Math.round(process.memoryUsage().rss / 1024);
  console.log('2/5 Node 同进程 JS 核心（仅兼容路径参考）...');
  out.nodeInProcessCore = measureNodeInProcessCore();
  console.log('3/5 JVM 冷启动（5 次）...');
  out.jvmColdStart = await measureJvmColdStarts();
  out.environment.java = out.jvmColdStart.versions ? out.jvmColdStart.versions.java : null;
  console.log('4/5 JVM 热执行与内存...');
  out.jvmWarm = await measureJvmWarm();
  console.log('5/5 声明式规则与批量编译对照...');
  out.declarativeRule = await measureDeclarative();
  out.batchCompile = await measureBatchCompile();

  const outDir = path.resolve(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'benchmark-results.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  console.log('written:', file);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
