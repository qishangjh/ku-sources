'use strict';
/**
 * 统一 URL 安全策略（普通 HTTP 与脚本 HTTP 共用）。
 *
 * 职责：
 *  - 协议白名单（仅 http/https）
 *  - IPv4 / IPv6 / localhost / 私网 / 链路本地 / 组播 / 保留 / 云元数据地址拒绝
 *  - DNS 预解析并锁定地址，连接时通过自定义 lookup 使用锁定 IP，避免 DNS Rebinding
 *  - 支持显式 allowPrivate（仅本机测试/受信任调用方；生产默认关闭）
 *
 * 接口变更说明：本模块为新增，不改变既有 httpRequest / runJs 的调用签名。
 */
const dns = require('node:dns/promises');
const net = require('node:net');

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const BLOCKED_HOSTNAMES = new Set(['localhost', 'ip6-localhost', 'ip6-loopback']);
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.localdomain', '.invalid', '.test'];
const REDACT_RE = /([^:/@]+:[^@/]+)@/g;
/** 云元数据地址：即使 allowPrivate=true（本机测试）也永不放行。 */
const METADATA_IPS = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200', 'fd00:ec2::254']);
const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata', 'instance-data']);

function redactUrl(raw) {
  return String(raw ?? '').replace(REDACT_RE, '[REDACTED]@');
}

/** 将 IPv4 点分十进制解析为 32 位无符号整数；非法返回 null。 */
function ipv4ToInt(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = (n << 8) | v;
  }
  return n >>> 0;
}

function inCidr4(ipInt, base, prefix) {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

/** 全面判定 IPv4 是否属于不可公开访问的地址段。 */
function isBlockedIpv4(ip) {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  const blocked = [
    ['0.0.0.0', 8],        // 本网络
    ['10.0.0.0', 8],       // RFC1918 私网
    ['100.64.0.0', 10],    // CGNAT / 运营商级 NAT
    ['127.0.0.0', 8],      // 回环
    ['169.254.0.0', 16],   // 链路本地，含云元数据 169.254.169.254
    ['172.16.0.0', 12],    // RFC1918 私网
    ['192.0.0.0', 24],     // IETF 协议保留
    ['192.0.2.0', 24],     // TEST-NET-1
    ['192.168.0.0', 16],   // RFC1918 私网
    ['198.18.0.0', 15],    // 基准测试保留
    ['198.51.100.0', 24],  // TEST-NET-2
    ['203.0.113.0', 24],   // TEST-NET-3
    ['224.0.0.0', 4],      // 组播
    ['240.0.0.0', 4],      // 保留（含 255.255.255.255 广播）
  ];
  return blocked.some(([base, prefix]) => inCidr4(n, ipv4ToInt(base), prefix));
}

/** 展开 IPv6 为 8 组 16 位整数；含内嵌 IPv4 时一并展开。非法返回 null。 */
function expandIpv6(ip) {
  let s = String(ip || '').toLowerCase().trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.includes('%')) return null; // 拒绝带 zone id 的作用域地址
  const v4Match = s.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4Match) {
    const v4 = ipv4ToInt(v4Match[1]);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    s = s.slice(0, v4Match.index) + hi + ':' + lo;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (chunk) => chunk === '' ? [] : chunk.split(':').map((h) => {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return NaN;
    return parseInt(h, 16);
  });
  const left = parse(halves[0]);
  const right = halves.length === 2 ? parse(halves[1]) : [];
  if ([...left, ...right].some(Number.isNaN)) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 2) {
    if (missing < 0) return null;
    return [...left, ...Array(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

/** 全面判定 IPv6（含 IPv4-mapped / compatible / 6to4 / NAT64 / Teredo）是否不可公开访问。 */
function isBlockedIpv6(ip) {
  const g = expandIpv6(ip);
  if (!g) return true;
  const isZero = (arr) => arr.every((x) => x === 0);
  if (isZero(g)) return true;                               // :: 未指定地址
  if (isZero(g.slice(0, 7)) && g[7] === 1) return true;     // ::1 回环
  // IPv4-mapped ::ffff:0:0/96 与 IPv4-compatible ::/96（含 ::127.0.0.1、::ffff:7f00:1）
  if (isZero(g.slice(0, 5)) && (g[5] === 0xffff || g[5] === 0)) {
    const v4 = `${(g[6] >> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >> 8) & 0xff}.${g[7] & 0xff}`;
    if (isBlockedIpv4(v4)) return true;
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true;              // fc00::/7 ULA
  if ((g[0] & 0xffc0) === 0xfe80) return true;              // fe80::/10 链路本地
  if ((g[0] & 0xffc0) === 0xfec0) return true;              // fec0::/10 站点本地（废弃）
  if ((g[0] & 0xff00) === 0xff00) return true;              // ff00::/8 组播
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;      // 2001:db8::/32 文档保留
  if (g[0] === 0x2001 && g[1] === 0x0000) return true;      // 2001::/32 Teredo
  if (g[0] === 0x2002) {                                    // 2002::/16 6to4，内嵌 IPv4 需判定
    const v4 = `${(g[1] >> 8) & 0xff}.${g[1] & 0xff}.${(g[2] >> 8) & 0xff}.${g[2] & 0xff}`;
    if (isBlockedIpv4(v4)) return true;
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b) {                 // 64:ff9b::/96 NAT64
    const v4 = `${(g[6] >> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >> 8) & 0xff}.${g[7] & 0xff}`;
    if (isBlockedIpv4(v4)) return true;
  }
  return false;
}

/** 是否属于 IPv4 回环 127.0.0.0/8（本机测试 allowPrivate 唯一放行的非公网段）。 */
function isLoopbackIpv4(ip) {
  const n = ipv4ToInt(ip);
  return n !== null && inCidr4(n, ipv4ToInt('127.0.0.0'), 8);
}

/** 规范化 IPv6 并判定是否为云元数据地址（含 ::ffff: 映射与展开形式）。 */
function isMetadataAddress(ip) {
  const v = String(ip || '').toLowerCase().trim();
  if (METADATA_IPS.has(v)) return true;
  const mapped = v.startsWith('::ffff:') ? v.slice(7) : v;
  if (METADATA_IPS.has(mapped)) return true;
  const g = expandIpv6(v);
  if (g && expandIpv6('fd00:ec2::254')?.every((x, i) => g[i] === x)) return true;
  return false;
}

/** 判定单个 IP 是否可公开访问（返回 true 表示允许）。 */
function isPublicIp(ip) {
  const v = String(ip || '').toLowerCase().trim();
  if (!v || v.includes('%')) return false;
  if (net.isIPv4(v)) return !isBlockedIpv4(v);
  if (net.isIPv6(v)) return !isBlockedIpv6(v);
  return false;
}

/** 允许私网仅用于显式测试/受信任本机调用；explicit=false 始终覆盖环境变量。 */
function resolveAllowPrivate(explicit) {
  if (explicit === false) return false;
  if (explicit === true) return true;
  return process.env.KU_ALLOW_PRIVATE === '1';
}

/** 静态 URL 校验：协议、主机名与字面量 IP。返回规范化 URL。 */
function assertSafeUrl(rawUrl, opts = {}) {
  let u;
  try { u = new URL(String(rawUrl || '')); }
  catch (_) { throw Object.assign(new Error('URL 非法: ' + redactUrl(rawUrl).slice(0, 120)), { code: 'URL_INVALID' }); }
  if (!ALLOWED_PROTOCOLS.has(u.protocol)) {
    throw Object.assign(new Error('仅允许 http/https 协议: ' + u.protocol), { code: 'URL_PROTOCOL_BLOCKED' });
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host.includes('%')) {
    throw Object.assign(new Error('URL 主机名非法'), { code: 'URL_HOST_BLOCKED' });
  }
  if (METADATA_HOSTS.has(host)) {
    throw Object.assign(new Error('拒绝访问云元数据主机名: ' + host), { code: 'URL_METADATA_BLOCKED' });
  }
  if (isMetadataAddress(host)) {
    throw Object.assign(new Error('拒绝访问云元数据地址: ' + host), { code: 'URL_METADATA_BLOCKED' });
  }
  const allowPrivate = resolveAllowPrivate(opts.allowPrivate);
  // IP 字面量优先判定，避免公网 IPv6（无点）被误判为单标签主机名
  if (net.isIP(host)) {
    if (allowPrivate) {
      if (!isLoopbackIpv4(host)) {
        throw Object.assign(new Error('本机测试模式仅允许 IPv4 回环地址: ' + host), { code: 'URL_IP_BLOCKED' });
      }
      return u;
    }
    if (!isPublicIp(host)) {
      throw Object.assign(new Error('拒绝访问私网/回环/元数据地址: ' + host), { code: 'URL_IP_BLOCKED' });
    }
    return u;
  }
  if (allowPrivate) return u;
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes('.')) {
    throw Object.assign(new Error('拒绝访问本机/内网主机名: ' + host), { code: 'URL_HOST_BLOCKED' });
  }
  // URL 会将 2130706433 等规范化为 127.0.0.1，但 0177.0.0.1 等需额外按 IPv4 判定
  if (/^[0-9a-fx.]+$/i.test(host) && ipv4ToInt(host) !== null && isBlockedIpv4(host)) {
    throw Object.assign(new Error('拒绝访问模糊私网地址: ' + host), { code: 'URL_IP_BLOCKED' });
  }
  return u;
}

/**
 * 解析并锁定 URL 目标地址。实际连接必须使用返回的 addresses，
 * 通过 makePinnedLookup 注入，避免 DNS 解析与连接之间发生 Rebinding。
 */
async function resolvePinnedUrl(rawUrl, opts = {}) {
  const u = assertSafeUrl(rawUrl, opts);
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const allowPrivate = resolveAllowPrivate(opts.allowPrivate);
  let addresses;
  if (net.isIP(host)) {
    addresses = [net.isIPv6(host) ? host : host];
    if (!allowPrivate && !isPublicIp(host)) {
      throw Object.assign(new Error('拒绝访问私网/回环/元数据地址: ' + host), { code: 'URL_IP_BLOCKED' });
    }
  } else {
    let records;
    try { records = await dns.lookup(host, { all: true, verbatim: true }); }
    catch (e) { throw Object.assign(new Error('域名解析失败: ' + host + ' (' + e.code + ')'), { code: 'DNS_LOOKUP_FAILED' }); }
    if (!records.length) throw Object.assign(new Error('域名无解析记录: ' + host), { code: 'DNS_LOOKUP_FAILED' });
    addresses = [...new Set(records.map((r) => r.address))];
    if (addresses.some((ip) => isMetadataAddress(ip))) {
      throw Object.assign(new Error('拒绝解析到云元数据地址: ' + host), { code: 'URL_METADATA_BLOCKED' });
    }
    if (allowPrivate) {
      // 本机测试模式仅允许解析到 127.0.0.0/8，避免重定向或域名解析跳到任意内网/IPv6
      if (addresses.some((ip) => !isLoopbackIpv4(ip))) {
        throw Object.assign(new Error('本机测试模式仅允许解析到 IPv4 回环: ' + host), { code: 'DNS_PRIVATE_ADDRESS' });
      }
    } else if (addresses.some((ip) => !isPublicIp(ip))) {
      throw Object.assign(new Error('拒绝解析到私网/回环/元数据地址: ' + host), { code: 'DNS_PRIVATE_ADDRESS' });
    }
  }
  return { url: u, hostname: host, port: u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80), addresses, allowPrivate };
}

/** 生成与 http(s).request 兼容的 lookup，只返回已校验的锁定 IP。 */
function makePinnedLookup(pinned) {
  return function pinnedLookup(hostname, options, callback) {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'object' && options ? options : {};
    const family = opts.family || 0;
    const list = pinned.addresses.filter((ip) => !family || net.isIP(ip) === family);
    const chosen = (list.length ? list : pinned.addresses)[0];
    if (!chosen) return cb(Object.assign(new Error('无可用锁定地址'), { code: 'ENOTFOUND' }));
    if (opts.all) return cb(null, [{ address: chosen, family: net.isIP(chosen) }]);
    return cb(null, chosen, net.isIP(chosen));
  };
}

module.exports = {
  ALLOWED_PROTOCOLS, isPublicIp, isBlockedIpv4, isBlockedIpv6, expandIpv6, isMetadataAddress,
  resolveAllowPrivate, assertSafeUrl, resolvePinnedUrl, makePinnedLookup, redactUrl,
};
