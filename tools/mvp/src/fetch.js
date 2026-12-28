'use strict';
/**
 * Polite HTTP layer: the ONLY network egress in the MVP.
 * - single root-host concurrency = 1, minimum 1000ms interval per host
 * - bounded timeout and response size
 * - charset-aware decoding (gbk / gb18030 / utf-8)
 */
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const hostLocks = new Map();
const MIN_HOST_INTERVAL_MS = 1000;
const MAX_BYTES = 2 * 1024 * 1024;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function decodeBuffer(buf, charsetHint) {
  const head = buf.subarray(0, 2048).toString('latin1');
  const meta = head.match(/charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i);
  const candidates = [charsetHint, meta && meta[1], 'utf-8'].filter(Boolean);
  for (const enc of candidates) {
    try {
      const label = /^gb/i.test(enc) ? 'gb18030' : enc;
      return { text: new TextDecoder(label, { fatal: true }).decode(buf), charset: label };
    } catch (_) { /* try next */ }
  }
  return { text: new TextDecoder('utf-8').decode(buf), charset: 'utf-8' };
}

async function httpRequest(url, opts = {}) {
  const timeoutMs = opts.timeoutMs || 10000;
  const started = Date.now();
  const u = new URL(url);
  const host = u.host.toLowerCase();
  // serialized per-host queue with polite interval
  const prev = hostLocks.get(host) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  hostLocks.set(host, prev.then(() => gate));
  await prev;
  const last = hostLocks.get('__last__' + host) || 0;
  const wait = Math.max(0, MIN_HOST_INTERVAL_MS - (Date.now() - last));
  if (wait > 0) await sleep(wait);
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const onExternalAbort = () => ac.abort();
    if (opts.signal) {
      if (opts.signal.aborted) ac.abort();
      else opts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const method = String(opts.method || 'GET').toUpperCase();
    const headers = {
      'User-Agent': UA,
      'Accept-Language': 'zh-CN,zh;q=0.9',
      ...(method === 'POST' && opts.body && !Object.keys(opts.headers || {}).some((k) => k.toLowerCase() === 'content-type')
        ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(opts.headers || {}),
    };
    let resp;
    try {
      resp = await fetch(url, {
        method,
        headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : opts.body,
        redirect: 'follow',
        signal: ac.signal,
      });
    } finally { clearTimeout(timer); if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort); }
    const buf = Buffer.from(await resp.arrayBuffer());
    const truncated = buf.length > MAX_BYTES;
    const slice = truncated ? buf.subarray(0, MAX_BYTES) : buf;
    const ct = resp.headers.get('content-type') || '';
    const ctCharset = (ct.match(/charset\s*=\s*([a-zA-Z0-9_-]+)/i) || [])[1];
    const { text, charset } = decodeBuffer(slice, ctCharset);
    hostLocks.set('__last__' + host, Date.now());
    return {
      ok: resp.ok, status: resp.status, url: resp.url, finalUrl: resp.url,
      method, contentType: ct, charset, body: text, bytes: buf.length,
      elapsedMs: Date.now() - started, truncated,
    };
  } finally { release(); }
}

function httpGet(url, opts = {}) {
  return httpRequest(url, { ...opts, method: 'GET' });
}

module.exports = { httpGet, httpRequest, decodeBuffer, MIN_HOST_INTERVAL_MS };
