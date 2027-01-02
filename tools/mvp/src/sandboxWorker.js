'use strict';
/**
 * 独立低权限沙箱进程入口。
 * 仅从 stdin 读取 JSON payload（不接收 argv/宿主环境变量），调用 jsRuntimeCore 求值，
 * 网络仅经 makeSyncHttp → scriptHttpWorker（统一 urlGuard 策略）。
 * 输出严格限定为 { ok, value, events, errorKind, sharedVars }。
 *
 * 支持两种模式：
 *  - 单次模式（默认）：stdin 读全量 payload → 求值一次 → 输出结果后退出；
 *  - 常驻模式（`--resident`）：按 NDJSON 行读取 `{id,payload}`，逐条求值并输出 `{id,result}`，
 *    供校验会话复用进程，避免每次脚本求值都支付 node 启动开销（每次求值仍新建 vm context）。
 */
const { runJsCore, makeSyncHttp, DEFAULT_PROBE_TIMEOUT_MS } = require('./jsRuntimeCore');

const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;

function buildCtx(payload) {
  const timeoutMs = Math.min(15000, Math.max(1000, Number(payload.timeoutMs) || DEFAULT_PROBE_TIMEOUT_MS));
  return {
    ...payload,
    timeoutMs,
    sharedVars: payload.sharedVars && typeof payload.sharedVars === 'object' ? { ...payload.sharedVars } : Object.create(null),
    syncHttp: payload.scriptProbe === true ? makeSyncHttp() : undefined,
  };
}

function runPayload(payload) {
  try {
    const r = runJsCore(payload.code, buildCtx(payload));
    return {
      ok: r.ok === true,
      value: String(r.value ?? '').slice(0, 64 * 1024),
      events: Array.isArray(r.events) ? r.events.slice(0, 100) : [],
      errorKind: r.errorKind || null,
      sharedVars: r.sharedVars && typeof r.sharedVars === 'object' ? r.sharedVars : undefined,
    };
  } catch (e) {
    return {
      ok: false, value: '',
      events: [{ kind: 'sandbox_error', reason: '沙箱执行异常: ' + String((e && e.message) || e).slice(0, 160) }],
      errorKind: 'JS_SANDBOX_ERROR',
    };
  }
}

async function runOnce() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_PAYLOAD_BYTES) {
      process.stdout.write(JSON.stringify({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '沙箱输入过大' }], errorKind: 'JS_SANDBOX_PAYLOAD_LIMIT' }));
      return;
    }
    chunks.push(chunk);
  }
  let payload = {};
  try { payload = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}'); }
  catch (_) {
    process.stdout.write(JSON.stringify({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '沙箱输入 JSON 非法' }], errorKind: 'JS_SANDBOX_ERROR' }));
    return;
  }
  process.stdout.write(JSON.stringify(runPayload(payload)));
}

function runResident() {
  let buffer = '';
  const jsLibCache = new Map();
  // 与父进程（sandboxProcess.js JSLIB_CACHE_MAX）保持一致的 LRU 容量：
  // 父进程只有在确认 worker 仍持有该 hash 时才只发 hash，两侧必须同序淘汰。
  const JSLIB_CACHE_MAX = 4;
  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      if (!line.trim()) continue;
      let req;
      try { req = JSON.parse(line); }
      catch (_) {
        process.stdout.write(JSON.stringify({ id: null, result: { ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '沙箱输入 JSON 非法' }], errorKind: 'JS_SANDBOX_ERROR' } }) + '\n');
        continue;
      }
      const id = req && req.id !== undefined ? req.id : null;
      if (Buffer.byteLength(line) > MAX_PAYLOAD_BYTES) {
        process.stdout.write(JSON.stringify({ id, result: { ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '沙箱输入过大' }], errorKind: 'JS_SANDBOX_PAYLOAD_LIMIT' } }) + '\n');
        continue;
      }
      const payload = req && req.payload && typeof req.payload === 'object' ? req.payload : {};
      // 同一常驻 worker 复用已传输的 jsLib：仅首次带完整内容，后续按 hash 取缓存
      let jsLibMiss = false;
      if (payload.jsLibHash) {
        if (typeof payload.jsLib === 'string' && payload.jsLib) {
          if (jsLibCache.has(payload.jsLibHash)) jsLibCache.delete(payload.jsLibHash);
          jsLibCache.set(payload.jsLibHash, payload.jsLib);
          while (jsLibCache.size > JSLIB_CACHE_MAX) jsLibCache.delete(jsLibCache.keys().next().value);
        } else if (jsLibCache.has(payload.jsLibHash)) {
          const cached = jsLibCache.get(payload.jsLibHash);
          jsLibCache.delete(payload.jsLibHash);
          jsLibCache.set(payload.jsLibHash, cached);
          payload.jsLib = cached;
        } else {
          // 缓存未命中：显式告知父进程，由父进程重发完整 jsLib，避免静默在无 jsLib 环境下执行
          jsLibMiss = true;
        }
      }
      const result = runPayload(payload);
      if (jsLibMiss) result.jsLibMiss = true;
      process.stdout.write(JSON.stringify({ id, result }) + '\n');
    }
  });
  process.stdin.on('end', () => process.exit(0));
  process.stdin.resume();
}

if (process.argv.includes('--resident')) runResident();
else runOnce();
