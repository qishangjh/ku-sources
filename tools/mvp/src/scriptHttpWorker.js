'use strict';
/**
 * 同步 HTTP 桥接子进程：供脚本实测沙箱中的 java.ajax / java.get / java.post 使用。
 * Legado 脚本是同步调用语义，Node 主线无法在 vm 内 await，因此用 execFileSync 同步等待本进程返回。
 * 安全约束：仅 http/https、拒绝私网/回环地址（防 SSRF）、有超时与响应大小上限。
 * 用法：node scriptHttpWorker.js '<JSON payload>'
 */
const dns = require('node:dns/promises');
const net = require('node:net');
const { httpRequest } = require('./fetch');

function isPrivateIp(ip) {
  const v = String(ip || '').toLowerCase();
  if (net.isIPv6(v)) {
    if (v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true;
    if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
    return false;
  }
  const parts = v.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127);
}

async function assertPublicUrl(rawUrl, allowPrivate) {
  let u;
  try { u = new URL(String(rawUrl || '')); }
  catch (_) { throw new Error('脚本请求地址非法: ' + String(rawUrl || '').slice(0, 120)); }
  if (!/^https?:$/i.test(u.protocol)) throw new Error('脚本仅允许 http/https 请求');
  if (allowPrivate) return u;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('脚本请求拒绝访问本机/内网地址');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('脚本请求拒绝访问私网地址');
  } else {
    let addrs = [];
    try { addrs = await dns.lookup(host, { all: true }); } catch (_) { throw new Error('脚本请求域名解析失败: ' + host); }
    if (addrs.some((a) => isPrivateIp(a.address))) throw new Error('脚本请求拒绝解析到私网地址');
  }
  return u;
}

async function main() {
  let opts = {};
  try { opts = JSON.parse(process.argv[2] || '{}'); }
  catch (_) { opts = {}; }
  try {
    const u = await assertPublicUrl(opts.url, opts.allowPrivate === true);
    const resp = await httpRequest(u.toString(), {
      method: opts.method || 'GET',
      body: opts.body,
      headers: opts.headers || undefined,
      timeoutMs: Math.min(12000, Math.max(1000, Number(opts.timeoutMs) || 6000)),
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
