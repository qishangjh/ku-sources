'use strict';
/**
 * JS 规则运行时入口：把不可信脚本调度到独立低权限进程执行。
 *  - 默认只读沙箱与脚本实测模式均走 sandboxProcess → sandboxWorker（nobody + 最小 env + 只读 fs + 资源限额）
 *  - runJsAsync 为非阻塞版本，供 checkSource 使用，避免阻塞 Web 事件循环
 *  - P0-4：宿主函数型 syncHttp 默认 fail-closed（JS_SANDBOX_COMPAT_FORBIDDEN），不再同进程降级；
 *    仅当测试代码显式传入 TEST_COMPAT_SYNC_HTTP 符号开关时才允许同进程受控 vm，Web/CLI 无法触达。
 *  - 保持 runJs(rawCode, ctx) 同步签名与返回结构不变，兼容既有规则引擎调用点。
 */
const { runJsCore, makeSyncHttp, TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_MAX_REQUESTS } = require('./jsRuntimeCore');
const { runInIsolatedProcess, runInIsolatedProcessAsync } = require('./sandboxProcess');

/** 仅测试代码可导入并使用的显式开关（Symbol 键无法通过 JSON / Web / CLI 参数传递）。 */
const TEST_COMPAT_SYNC_HTTP = Symbol('ku-sources.test.syncHttp');

const SERIALIZABLE_CTX = [
  'html', 'baseUrl', 'result', 'json', 'key', 'page', 'source', 'book',
  'vars', 'outputHints', 'timeoutMs', 'maxRequests', 'allowPrivate', 'scriptProbe',
  'jsLib',
];

function buildPayload(rawCode, ctx) {
  const probe = ctx.scriptProbe === true;
  const timeoutMs = probe
    ? Math.min(15000, Math.max(1000, Number(ctx.timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS))
    : TIMEOUT_MS;
  const payload = { code: String(rawCode || ''), timeoutMs, scriptProbe: probe };
  for (const k of SERIALIZABLE_CTX) {
    if (ctx[k] !== undefined) payload[k] = ctx[k];
  }
  payload.sharedVars = ctx.sharedVars && typeof ctx.sharedVars === 'object' ? { ...ctx.sharedVars } : {};
  // 隔离子进程使用最小 env，不继承宿主变量；显式透传测试/本机策略开关以保持与主线一致
  payload.allowPrivate = ctx.allowPrivate === undefined
    ? process.env.KU_ALLOW_PRIVATE === '1'
    : ctx.allowPrivate === true;
  return { payload, timeoutMs };
}

function compatResult(rawCode, ctx) {
  const out = runJsCore(rawCode, ctx);
  const events = Array.isArray(out.events) ? out.events : [];
  events.push({ kind: 'sandbox_compat', reason: '显式测试开关启用同进程受控 vm；独立进程隔离未启用（仅测试代码可达）' });
  return { ...out, events };
}

/** P0-4 fail-closed：任何生产入口传入函数型 syncHttp 都被拒绝，不进入同进程 vm。 */
function forbiddenCompat() {
  return {
    ok: false,
    value: '',
    events: [{ kind: 'sandbox_compat_forbidden', reason: '拒绝宿主注入 syncHttp：不可信脚本必须在独立低权限进程执行' }],
    errorKind: 'JS_SANDBOX_COMPAT_FORBIDDEN',
    isolation: { isolated: true, degraded: false, reasons: [] },
  };
}

function resolveExecution(rawCode, ctx) {
  if (typeof ctx.syncHttp === 'function') {
    if (ctx[TEST_COMPAT_SYNC_HTTP] === true) return { compat: true };
    return { compat: false, forbidden: true };
  }
  return { compat: false, forbidden: false };
}

function mergeSharedVars(out, ctx) {
  if (out.sharedVars && ctx.sharedVars && typeof ctx.sharedVars === 'object') {
    for (const [k, v] of Object.entries(out.sharedVars)) ctx.sharedVars[k] = v;
  }
  return out;
}

function runJs(rawCode, ctx = {}) {
  const mode = resolveExecution(rawCode, ctx);
  if (mode.forbidden) return forbiddenCompat();
  if (mode.compat) return compatResult(rawCode, ctx);
  const { payload, timeoutMs } = buildPayload(rawCode, ctx);
  return mergeSharedVars(runInIsolatedProcess(payload, timeoutMs), ctx);
}

async function runJsAsync(rawCode, ctx = {}) {
  const mode = resolveExecution(rawCode, ctx);
  if (mode.forbidden) return forbiddenCompat();
  if (mode.compat) return compatResult(rawCode, ctx);
  const { payload, timeoutMs } = buildPayload(rawCode, ctx);
  return mergeSharedVars(await runInIsolatedProcessAsync(payload, timeoutMs), ctx);
}

module.exports = {
  runJs, runJsAsync, makeSyncHttp, TEST_COMPAT_SYNC_HTTP,
  TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_MAX_REQUESTS,
};
