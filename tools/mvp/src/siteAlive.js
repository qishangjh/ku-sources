'use strict';
/**
 * 站点存活判定（基于多轮探测结果，纯函数，不发起网络请求）。
 * 经验来源：167 条「网站失效」标签逐条复测 —— 绝大多数为历史误标或反爬/超时，
 * 真实失效只占少数；误删代价远高于保留，因此仅输出证据确凿的 DEAD。
 */
const DNS_FAIL_RE = /ENOTFOUND|EAI_AGAIN|ENODATA|ENETUNREACH|EHOSTUNREACH|EBADNAME|ESERVFAIL/i;
const CONN_FAIL_RE = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ERR_TLS|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_HAS_EXPIRED|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ERR_SSL/i;
const GONE_CONTENT_RE = /(本站已暂停运营|站点已暂停|网站已关闭|该网站已停止|域名已过期|域名已到期|域名停放|site offline|domain is for sale|buy this domain|parked free|welcome to tengine|welcome to nginx|apache2? ubuntu default page|default web site page)/i;
const PARKED_HOST_RE = /(urldance\.com|sedoparking|hugedomains|afternic|bodis\.com|domainmarket|parkingcrew)/i;
const API_HOST_RE = /(^|\.)api\./i;

/** 停服公告、服务器默认页、域名停放跳转 —— 即使 HTTP 200 也算真失效 */
function looksGone(probe) {
  if (!probe || !probe.ok) return false;
  const content = `${probe.title || ''} ${probe.text || ''}`;
  if (GONE_CONTENT_RE.test(content)) return true;
  try {
    const base = new URL(probe.url || probe.finalUrl || '');
    const final = new URL(probe.finalUrl || base);
    if (final.hostname !== base.hostname && PARKED_HOST_RE.test(final.hostname)) return true;
  } catch (_) {}
  return false;
}

function classifySiteAlive({ url = '', probes = [], searchProbe = null, success = false } = {}) {
  if (success) return { category: 'PROTECTED_SUCCESS', reason: '已确定成功源，不删除' };
  const p = Array.isArray(probes) ? probes.filter(Boolean) : [];
  if (!p.length) return { category: 'UNKNOWN', reason: '无探测结果' };
  const last = p[p.length - 1];
  for (const x of p) if (looksGone(x)) return { category: 'DEAD', reason: '返回停服公告/服务器默认页/域名停放页' };
  const allFail = p.every((x) => !x.ok);
  if (allFail && p.every((x) => DNS_FAIL_RE.test(x.code || ''))) {
    return { category: 'DEAD', reason: `域名 DNS 解析失败（${last.code}）` };
  }
  if (allFail && p.every((x) => CONN_FAIL_RE.test(x.code || ''))) {
    return { category: 'DEAD', reason: `站点连接失败（${last.code}）` };
  }
  if (p.every((x) => x.ok && (x.status === 502 || x.status === 503 || x.status === 504))) {
    if (searchProbe && searchProbe.ok && searchProbe.status >= 200 && searchProbe.status < 500) {
      return { category: 'UNKNOWN', reason: '主页网关错误但搜索端点可用，需人工复核' };
    }
    return { category: 'DEAD', reason: `主页与搜索端点持续 HTTP ${last.status}` };
  }
  if (p.every((x) => x.ok && (x.status === 404 || x.status === 410))) {
    // API 域名的根路径 404 属正常，不能据此判定站点失效
    if (API_HOST_RE.test(url) || (searchProbe && searchProbe.ok && searchProbe.status < 400)) {
      return { category: 'ALIVE', reason: 'API 域名根路径无页面或搜索端点可用' };
    }
    return { category: 'DEAD', reason: `主页持续 HTTP ${last.status}` };
  }
  if (last.ok && [401, 403, 429].includes(last.status)) {
    return { category: 'ALIVE_BLOCKED', reason: `HTTP ${last.status}，站点存活但存在反爬/风控` };
  }
  if (last.ok && last.status >= 200 && last.status < 400) {
    return { category: 'ALIVE', reason: `主页 HTTP ${last.status}` };
  }
  return { category: 'UNKNOWN', reason: '探测结果不足以判定站点失效（超时/维护/偶发错误）' };
}

module.exports = { classifySiteAlive, looksGone };
