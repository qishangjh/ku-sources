'use strict';
/**
 * 同步 HTTP 桥接子进程：供脚本实测沙箱中的 java.ajax / java.get / java.post 使用。
 * Legado 脚本是同步调用语义，Node 主线无法在 vm 内 await，因此用 execFileSync 同步等待本进程返回。
 * 安全约束：复用 fetch.js + urlGuard.js 的统一策略（协议白名单、私网/回环/元数据拒绝、
 * DNS 解析锁定防 Rebinding、每次重定向复核、流式响应体上限）；payload 仅从 stdin 读取，不进 argv。
 * 用法：node scriptHttpWorker.js < payload.json
 */
const { httpRequest, MAX_BYTES } = require('./fetch');

const MAX_PAYLOAD_BYTES = 64 * 1024;

async function readPayload() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_PAYLOAD_BYTES) throw new Error('脚本请求参数过大');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
}

async function main() {
  let opts = {};
  try { opts = await readPayload(); }
  catch (_) { opts = {}; }
  try {
    const resp = await httpRequest(String(opts.url || ''), {
      method: opts.method || 'GET',
      body: opts.body,
      headers: opts.headers || undefined,
      timeoutMs: Math.min(12000, Math.max(1000, Number(opts.timeoutMs) || 6000)),
      allowPrivate: opts.allowPrivate === undefined ? undefined : opts.allowPrivate === true,
      maxBytes: MAX_BYTES,
    });
    process.stdout.write(JSON.stringify({
      ok: resp.ok, status: resp.status, body: resp.body, url: resp.url,
      contentType: resp.contentType, charset: resp.charset, error: resp.ok ? '' : `HTTP ${resp.status}`,
    }));
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, status: 0, body: '', url: String(opts.url || ''), error: String(e.message || e).slice(0, 300) }));
  }
}

main();
