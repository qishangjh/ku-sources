'use strict';
/**
 * JS 规则运行时入口：把不可信脚本调度到独立低权限进程执行。
 *  - 默认只读沙箱与脚本实测模式均走 sandboxProcess → sandboxWorker（nobody + 最小 env + 只读 fs + 资源限额）
 *  - runJsAsync 为非阻塞版本，供 checkSource 使用，避免阻塞 Web 事件循环
 *  - 仅当调用方显式注入自定义 syncHttp（受信宿主/本地测试 mock）时使用同进程受控 vm 兼容路径，
 *    并明确写出 sandbox_compat 诊断，绝不静默声称已隔离。
 *  - 保持 runJs(rawCode, ctx) 同步签名与返回结构不变，兼容既有规则引擎调用点。
 */
const { runJsCore, makeSyncHttp, TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_MAX_REQUESTS } = require('./jsRuntimeCore');
const { runInIsolatedProcess, runInIsolatedProcessAsync } = require('./sandboxProcess');

const SERIALIZABLE_CTX = [
  'html', 'baseUrl', 'result', 'json', 'key', 'page', 'source', 'book',
  'vars', 'outputHints', 'timeoutMs', 'maxRequests', 'allowPrivate', 'scriptProbe',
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
  events.push({ kind: 'sandbox_compat', reason: '宿主注入 syncHttp，使用同进程受控 vm；独立进程隔离未启用（仅受信宿主/测试）' });
  return { ...out, events };
}

function mergeSharedVars(out, ctx) {
  if (out.sharedVars && ctx.sharedVars && typeof ctx.sharedVars === 'object') {
    for (const [k, v] of Object.entries(out.sharedVars)) ctx.sharedVars[k] = v;
  }
  return out;
}

function runJs(rawCode, ctx = {}) {
  if (typeof ctx.syncHttp === 'function') return compatResult(rawCode, ctx);
  const { payload, timeoutMs } = buildPayload(rawCode, ctx);
  return mergeSharedVars(runInIsolatedProcess(payload, timeoutMs), ctx);
}

async function runJsAsync(rawCode, ctx = {}) {
  if (typeof ctx.syncHttp === 'function') return compatResult(rawCode, ctx);
  const { payload, timeoutMs } = buildPayload(rawCode, ctx);
  return mergeSharedVars(await runInIsolatedProcessAsync(payload, timeoutMs), ctx);
}

module.exports = { runJs, runJsAsync, makeSyncHttp, TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS, DEFAULT_MAX_REQUESTS };
