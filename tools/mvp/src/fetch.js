'use strict';
/**
 * Polite HTTP layer: the ONLY direct network egress in the MVP.
 * - single root-host concurrency = 1, minimum 1000ms interval per host
 * - 统一 URL 安全策略（urlGuard）：协议白名单、私网/回环/元数据拒绝、DNS 解析锁定防 Rebinding、每次重定向复核
 * - 流式读取响应体（含解压后字节上限），达到上限立即销毁连接并取消剩余响应流
 * - 有界总超时覆盖重定向与响应体读取；charset-aware 解码（gbk / gb18030 / utf-8）
 */
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const { resolvePinnedUrl, makePinnedLookup, redactUrl } = require('./urlGuard');

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const DEFAULT_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const hostLocks = new Map();
// 按 host 复用 keep-alive 连接（同域仍 maxSockets=1）：一条源多次请求不再每次重新 TCP/TLS 握手
const hostAgents = new Map();
const MAX_HOST_AGENTS = 200;
const hostLast = new Map();
const HOST_LAST_TTL_MS = 10 * 60 * 1000;
const MIN_HOST_INTERVAL_MS = 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization', 'referer']);
// 礼貌退避重试：仅对幂等 GET/HEAD 的非挑战类 403/429/503 重试一次，不求解任何验证挑战
const RETRYABLE_STATUSES = new Set([403, 429, 503]);
const RETRY_BACKOFF_MS = 400;

/** 识别站点要求浏览器人机验证的挑战响应（如 Cloudflare Turnstile），不做任何求解或规避。 */
function isBrowserChallenge(resp) {
  if (!resp) return false;
  const headers = resp.headers || {};
  const body = String(resp.body || '');
  if (/challenge/i.test(String(headers['cf-mitigated'] || ''))) return true;
  if (/cloudflare/i.test(String(headers.server || ''))
      && /Just a moment|Attention Required|Checking your browser|cf-challenge/i.test(body)) return true;
  return false;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function activeSocketCount(agent) {
  const sockets = agent && agent.sockets;
  if (!sockets) return 0;
  let n = 0;
  for (const k of Object.keys(sockets)) n += sockets[k].length;
  return n;
}

function agentForHost(pinned) {
  const key = `${pinned.url.protocol}//${pinned.url.host}`;
  let agent = hostAgents.get(key);
  if (agent) {
    // LRU：命中后移到队尾，保证淘汰的是最久未使用的 host
    hostAgents.delete(key);
    hostAgents.set(key, agent);
    return agent;
  }
  const AgentCtor = pinned.url.protocol === 'https:' ? https.Agent : http.Agent;
  agent = new AgentCtor({ keepAlive: true, maxSockets: 1, maxFreeSockets: 1, keepAliveMsecs: 30000 });
  if (hostAgents.size >= MAX_HOST_AGENTS) {
    // 跳过仍有在途连接的 agent，避免掐断正在进行的请求；全忙时允许暂时超出上限（受并发数约束）
    for (const [k, oldAgent] of hostAgents) {
      if (activeSocketCount(oldAgent) > 0) continue;
      hostAgents.delete(k);
      try { oldAgent.destroy(); } catch (_) {}
      if (hostAgents.size < MAX_HOST_AGENTS) break;
    }
  }
  hostAgents.set(key, agent);
  return agent;
}

function pruneHostLast(now) {
  if (hostLast.size <= 500) return;
  for (const [host, ts] of hostLast) {
    if (now - ts > HOST_LAST_TTL_MS) hostLast.delete(host);
  }
}

/**
 * 在目标 host 的礼貌槽位内执行一次请求：
 * 取锁（同域 1 并发）→ 等满 ≥1000ms 间隔 → 执行 → 记录时间并释放锁。
 * 重定向每一跳与 403/429/503 每次重试都必须走这里，避免绕过同域限制。
 * hostLocks 只保存排队链，最后一个持有者释放后立即删除，避免只增不减。
 */
async function withHostSlot(host, fn) {
  const prev = hostLocks.get(host) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  const tail = prev.then(() => gate);
  hostLocks.set(host, tail);
  await prev;
  try {
    const last = hostLast.get(host) || 0;
    const wait = Math.max(0, MIN_HOST_INTERVAL_MS - (Date.now() - last));
    if (wait > 0) await sleep(wait);
    return await fn();
  } finally {
    hostLast.set(host, Date.now());
    pruneHostLast(Date.now());
    release();
    if (hostLocks.get(host) === tail) hostLocks.delete(host);
  }
}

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

function createDecompressor(encoding) {
  const e = String(encoding || '').toLowerCase().trim();
  if (e === 'gzip' || e === 'x-gzip') return zlib.createGunzip();
  if (e === 'deflate') return zlib.createInflate();
  if (e === 'br') return zlib.createBrotliDecompress();
  return null;
}

/** 流式读取一次 HTTP 响应，累计压缩输入与解压后字节，任一超过 maxBytes 立即销毁连接。 */
function readStream(req, resp, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const rawChunks = [];
    let bytes = 0;
    let compressedBytes = 0;
    let truncated = false;
    let done = false;
    const decompressor = createDecompressor(resp.headers['content-encoding']);
    let inflateError = false;

    const cleanup = () => {
      if (decompressor && !decompressor.destroyed) decompressor.destroy();
      if (!resp.destroyed) resp.destroy();
      if (!req.destroyed) req.destroy();
    };
    const finish = () => {
      if (done) return;
      done = true;
      cleanup();
      resolve({ buf: Buffer.concat(chunks), bytes, truncated });
    };
    const fail = (err) => {
      if (done) return;
      done = true;
      cleanup();
      reject(err);
    };
    const push = (chunk) => {
      if (done) return;
      bytes += chunk.length;
      if (bytes > maxBytes) {
        const overflow = maxBytes - (bytes - chunk.length);
        if (overflow > 0) chunks.push(chunk.subarray(0, overflow));
        bytes = maxBytes;
        truncated = true;
        finish();
        return;
      }
      chunks.push(chunk);
    };

    req.on('error', fail);
    resp.on('error', fail);
    resp.on('aborted', () => fail(Object.assign(new Error('响应被中断'), { code: 'RESPONSE_ABORTED' })));
    resp.on('data', (chunk) => {
      if (done) return;
      compressedBytes += chunk.length;
      if (compressedBytes > maxBytes) {
        truncated = true;
        return finish();
      }
      rawChunks.push(chunk);
      if (!decompressor) return push(chunk);
      if (inflateError) return push(chunk);
      if (!decompressor.write(chunk)) resp.pause();
    });
    resp.on('end', () => {
      if (done) return;
      if (!decompressor || inflateError) return finish();
      decompressor.end();
    });
    if (decompressor) {
      decompressor.on('data', push);
      decompressor.on('error', () => {
        // 解压流异常时退回原始字节，避免把非标准压缩响应误判为规则失效
        if (inflateError) return;
        inflateError = true;
        chunks.length = 0;
        bytes = 0;
        for (const c of rawChunks) push(c);
        if (truncated || done) finish();
      });
      decompressor.on('end', finish);
      decompressor.on('drain', () => resp.resume());
    }
  });
}

function singleRequest(pinned, { method, headers, body, maxBytes, signal }) {
  return new Promise((resolve, reject) => {
    const isHttps = pinned.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const reqHeaders = {
      'User-Agent': UA,
      'Accept': DEFAULT_ACCEPT,
      'Accept-Language': 'zh-CN,zh;q=0.9',
      ...headers,
      Host: pinned.url.host,
    };
    if (body !== undefined && body !== null && !Object.keys(headers || {}).some((k) => k.toLowerCase() === 'content-length')) {
      reqHeaders['Content-Length'] = Buffer.byteLength(String(body));
    }
    const req = transport.request({
      protocol: pinned.url.protocol,
      hostname: pinned.hostname,
      port: pinned.port,
      path: pinned.url.pathname + pinned.url.search,
      method,
      headers: reqHeaders,
      lookup: makePinnedLookup(pinned),
      ...(isHttps ? { servername: pinned.hostname } : {}),
      agent: agentForHost(pinned),
    });
    let settled = false;
    const onAbort = () => {
      done(reject, Object.assign(new Error('请求被取消/超时'), { code: 'REQUEST_ABORTED' }));
      if (!req.destroyed) req.destroy();
    };
    if (signal) {
      if (signal.aborted) throw Object.assign(new Error('请求被取消/超时'), { code: 'REQUEST_ABORTED' });
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(val);
    };
    req.on('response', (resp) => {
      const cl = Number(resp.headers['content-length']);
      // Content-Length 缺失或伪造时不能信任：有效声明过大则直接拒绝读取；实际读取仍由流控兜底
      if (Number.isFinite(cl) && cl > maxBytes) {
        resp.destroy();
        req.destroy();
        return done(resolve, { resp, buf: Buffer.alloc(0), bytes: 0, truncated: true });
      }
      readStream(req, resp, maxBytes).then(
        (r) => done(resolve, { resp, ...r }),
        (e) => done(reject, e),
      );
    });
    req.on('error', (e) => done(reject, e));
    if (body !== undefined && body !== null) req.write(String(body));
    req.end();
  });
}

async function httpRequest(rawUrl, opts = {}) {
  const timeoutMs = Math.max(100, Number(opts.timeoutMs) || 10000);
  const maxBytes = Math.max(1024, Number(opts.maxBytes) || MAX_BYTES);
  const maxRedirects = Number.isFinite(Number(opts.maxRedirects)) ? Math.max(0, Number(opts.maxRedirects)) : MAX_REDIRECTS;
  const started = Date.now();
  const ac = new AbortController();
  const onExternalAbort = () => ac.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ac.abort();
    else opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  let timer = null;
  let timerStarted = false;
  // 超时定时器在取得同域锁并等满间隔后才启动：同域排队不消耗自身超时
  const startTimeoutTimer = () => {
    if (timerStarted) return;
    timerStarted = true;
    timer = setTimeout(() => ac.abort(), timeoutMs);
  };

  try {
    let currentUrl = rawUrl;
    let method = String(opts.method || 'GET').toUpperCase();
    let body = method === 'GET' || method === 'HEAD' ? undefined : opts.body;
    let headers = {
      'Accept-Language': 'zh-CN,zh;q=0.9',
      ...(method === 'POST' && body && !Object.keys(opts.headers || {}).some((k) => k.toLowerCase() === 'content-type')
        ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(opts.headers || {}),
    };
    let redirectCount = 0;
    const maxBlockRetries = Number.isFinite(Number(opts.maxBlockRetries))
      ? Math.max(0, Math.min(2, Number(opts.maxBlockRetries))) : 1;
    let retryCount = 0;
    let pendingPinned = null;

    while (true) {
      // 每次请求（含每次重定向/重试）都重新解析并锁定 DNS，确保校验目标与连接目标一致
      let pinned;
      if (pendingPinned) {
        pinned = pendingPinned;
        pendingPinned = null;
      } else {
        try { pinned = await resolvePinnedUrl(currentUrl, { allowPrivate: opts.allowPrivate }); }
        catch (e) { e.redactedUrl = redactUrl(currentUrl); throw e; }
      }
      if (ac.signal.aborted) throw Object.assign(new Error('请求超时/取消'), { code: 'REQUEST_ABORTED' });

      const host = pinned.url.host.toLowerCase();
      // 每一跳/每次重试都重新取同域锁、等满间隔，再发包并在槽位内记录完成时间
      const r = await withHostSlot(host, async () => {
        startTimeoutTimer();
        if (ac.signal.aborted) throw Object.assign(new Error('请求超时/取消'), { code: 'REQUEST_ABORTED' });
        return singleRequest(pinned, { method, headers, body, maxBytes, signal: ac.signal });
      });
      const status = r.resp.statusCode || 0;
      const location = r.resp.headers.location;
      if (REDIRECT_STATUSES.has(status) && location) {
        if (redirectCount >= maxRedirects) {
          throw Object.assign(new Error('重定向次数超限（>' + maxRedirects + '）'), { code: 'TOO_MANY_REDIRECTS' });
        }
        const nextUrl = new URL(location, pinned.url).toString();
        const nextPinned = await resolvePinnedUrl(nextUrl, { allowPrivate: opts.allowPrivate });
        // 跨源重定向剥离请求凭据，避免泄漏到跳转目标
        if (nextPinned.url.origin !== pinned.url.origin) {
          headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !CREDENTIAL_HEADERS.has(k.toLowerCase())));
        }
        currentUrl = nextUrl;
        pendingPinned = nextPinned;
        redirectCount++;
        if (status === 303) { method = 'GET'; body = undefined; }
        continue;
      }

      const ct = r.resp.headers['content-type'] || '';
      const ctCharset = (ct.match(/charset\s*=\s*([a-zA-Z0-9_-]+)/i) || [])[1];
      const { text, charset } = decodeBuffer(r.buf, ctCharset);
      // 礼貌退避：仅对幂等 GET/HEAD 的非挑战类 403/429/503 重试一次；
      // 浏览器验证挑战页不重试，交给用户人工验证后继续，避免对站点加压
      if (retryCount < maxBlockRetries && RETRYABLE_STATUSES.has(status)
          && !isBrowserChallenge({ headers: r.resp.headers, body: text })
          && (method === 'GET' || method === 'HEAD') && !ac.signal.aborted) {
        retryCount++;
        await sleep(RETRY_BACKOFF_MS);
        if (ac.signal.aborted) throw Object.assign(new Error('请求超时/取消'), { code: 'REQUEST_ABORTED' });
        pendingPinned = pinned; // 同一 URL 重试，复用本次 DNS 锁定结果
        continue;
      }
      return {
        ok: status >= 200 && status < 300, status, url: currentUrl, finalUrl: currentUrl,
        method, contentType: ct, charset, body: text, bytes: r.bytes,
        elapsedMs: Date.now() - started, truncated: r.truncated, redirectCount, retryCount,
        headers: r.resp.headers,
        setCookies: r.resp.headers['set-cookie'] || [],
      };
    }
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}

function httpGet(url, opts = {}) {
  return httpRequest(url, { ...opts, method: 'GET' });
}

module.exports = { httpGet, httpRequest, decodeBuffer, isBrowserChallenge, MIN_HOST_INTERVAL_MS, MAX_BYTES, __debugHostLocks: () => ({ locks: hostLocks.size, last: hostLast.size, agents: hostAgents.size }), __destroyAgents: () => { for (const a of hostAgents.values()) { try { a.destroy(); } catch (_) {} } hostAgents.clear(); } };
