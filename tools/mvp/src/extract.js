'use strict';
/**
 * Static HTML -> single BookSource draft extractor (cheerio, no page JS execution).
 * Enhanced: POST forms with hidden fields, JSON API hints, pagination template,
 * charset detection, scored detail/TOC/content candidates, JS-rendered reasons.
 * Always returns an editable draft plus Chinese reasons; never silently fails.
 */
const cheerio = require('cheerio');
const { httpGet } = require('./fetch');
const { redactUrl } = require('./check');
const { matchTemplate } = require('./templates');

const KW_EXCLUDE_RE = /(?:pass|pwd|secret|token|auth|email|phone|login|user|verify|captcha)/i;
const KW_FIELD_RE = /(?:^|[_\-])(search|searchkey|keyword|key|words?|kw|q|s|query|sousuo)(?:$|[_\-])|搜索|关键词/i;
const STATIC_RES_RE = /\.(js|mjs|css|jsonp|webp|png|jpe?g|gif|svg|ico|woff2?|ttf|mp4|zip|rar)(?:\?|$)/i;
const PAGINATION_RE = /([?&])(page|p|pg|nowpage|currentpage)=(\d+)(?:&|$)/i;
const PAGINATION_PATH_RE = /\/(page|p)\/(\d+)(?:\/|$)/i;
const JSON_API_RE = /["'`]([^"'`\s]*(?:api|search|query|book|sou)[^"'`\s]*)["'`]/i;
const EXPLORE_LINK_RE = /分类|榜单|排行|最新|全部|玄幻|都市|言情|科幻|仙侠|历史|军事|游戏|漫画|fanlei|fenlei|category|sort|rank|top|list|booklist|hot/i;
const EXPLORE_EXCLUDE_RE = /javascript:|^\s*#|login|register|user|search|about|help|vip|pay|cart|download/i;

function detectCharset($, resp = {}) {
  const fromResp = resp.charset || '';
  const metaCharset = ($('meta[charset]').first().attr('charset') || '').trim();
  const httpEquiv = ($('meta[http-equiv]').toArray()
    .map((el) => $(el).attr('content') || '')
    .join(' ')
    .match(/charset\s*=\s*([a-zA-Z0-9_-]+)/i) || [])[1] || '';
  const charset = fromResp || metaCharset || httpEquiv || 'utf-8';
  return /^gb/i.test(charset) ? 'gb18030' : charset;
}

function encodeFormBody(pairs) {
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&').replace(/%7B%7B/g, '{{').replace(/%7D%7D/g, '}}');
}

function detectSearchForm($, baseUrl, charset, notes) {
  let searchUrl = '';
  let formMethod = 'GET';
  $('form').each((_, form) => {
    if (searchUrl) return;
    const $f = $(form);
    const inputs = $f.find('input').toArray();
    const kw = inputs.find((i) => {
      const meta = [i.attribs.name, i.attribs.id, i.attribs.placeholder].filter(Boolean).join(' ');
      if (KW_EXCLUDE_RE.test(meta)) return false;
      return KW_FIELD_RE.test(meta) || String(i.attribs.type || '').toLowerCase() === 'search';
    });
    if (!kw) return;
    const action = ($f.attr('action') || baseUrl).trim();
    let abs;
    try { abs = new URL(action, baseUrl).toString(); } catch (_) { return; }
    const method = ($f.attr('method') || 'GET').toUpperCase();
    const pname = kw.attribs.name || 'keyword';
    const hidden = inputs
      .filter((i) => String(i.attribs.type || '').toLowerCase() === 'hidden' && i.attribs.name)
      .map((i) => [i.attribs.name, i.attribs.value || '']);
    if (method === 'POST') {
      const body = encodeFormBody([...hidden, [pname, '{{key}}']]);
      searchUrl = `${abs},${JSON.stringify({ method: 'POST', body }, null, 2)}`;
      formMethod = 'POST';
      notes.push(`从 POST 搜索表单提取 searchUrl（参数 ${pname}，附带 ${hidden.length} 个隐藏字段）`);
    } else {
      const u = new URL(abs);
      for (const [k, v] of hidden) u.searchParams.set(k, v);
      u.searchParams.set(pname, '__KEY_PLACEHOLDER__');
      searchUrl = u.toString().replace('__KEY_PLACEHOLDER__', '{{key}}');
      formMethod = 'GET';
      notes.push(`从 GET 搜索表单提取 searchUrl（参数 ${pname}${hidden.length ? `，附带 ${hidden.length} 个隐藏字段` : ''}）`);
    }
  });
  if (/^gb/i.test(charset) && searchUrl) {
    searchUrl = `${searchUrl},${JSON.stringify({ charset }, null, 2)}`;
    notes.push(`页面编码为 ${charset}，searchUrl 已附带 charset 选项`);
  }
  return { searchUrl, formMethod };
}

function detectPagination(searchUrl, notes) {
  if (!searchUrl) return searchUrl;
  const m = searchUrl.match(PAGINATION_RE);
  if (m) {
    const updated = searchUrl.replace(PAGINATION_RE, `$1$2={{page}}`);
    if (updated !== searchUrl) {
      notes.push(`检测到分页参数 ${m[2]}，已生成 {{page}} 分页模板`);
      return updated;
    }
  }
  const pm = searchUrl.match(PAGINATION_PATH_RE);
  if (pm) {
    const updated = searchUrl.replace(PAGINATION_PATH_RE, `/$1/{{page}}`);
    if (updated !== searchUrl) {
      notes.push(`检测到路径分页 /${pm[1]}/${pm[2]}，已生成 {{page}} 分页模板`);
      return updated;
    }
  }
  return searchUrl;
}

function detectPaginationFromHtml($, searchUrl, notes) {
  if (!searchUrl) return searchUrl;
  const comma = searchUrl.indexOf(',{');
  const urlPart = comma >= 0 ? searchUrl.slice(0, comma) : searchUrl;
  const optionsPart = comma >= 0 ? searchUrl.slice(comma) : '';
  let base;
  try { base = new URL(urlPart); } catch (_) { return searchUrl; }
  if (PAGINATION_RE.test(urlPart) || PAGINATION_PATH_RE.test(urlPart)) return searchUrl;
  let pageParam = '';
  let pagePath = '';
  $('a[href]').each((_, el) => {
    if (pageParam || pagePath) return;
    let u;
    try { u = new URL($(el).attr('href'), base); } catch (_) { return; }
    if (u.origin !== base.origin || u.pathname !== base.pathname) return;
    const pm = u.pathname.match(PAGINATION_PATH_RE);
    if (pm && Number(pm[2]) >= 2) { pagePath = pm[1]; return; }
    for (const [k, v] of u.searchParams.entries()) {
      if (/^(page|p|pg|nowpage|currentpage)$/i.test(k) && /^\d+$/.test(v) && Number(v) >= 2) {
        pageParam = k;
        return;
      }
    }
  });
  let updated = urlPart;
  if (pageParam) {
    updated += (updated.includes('?') ? '&' : '?') + `${pageParam}={{page}}`;
    notes.push(`从分页链接识别到参数 ${pageParam}，已生成 {{page}} 分页模板`);
  } else if (pagePath) {
    updated = updated.replace(new RegExp(`/${pagePath}/\\d+`), `/${pagePath}/{{page}}`);
    notes.push(`从分页链接识别到路径 /${pagePath}/，已生成 {{page}} 分页模板`);
  }
  return updated + optionsPart;
}

function jsonPathForObject(obj, base = '$') {
  const nameKey = ['name', 'title', 'bookName', 'book_title', 'bookname'].find((k) => k in obj);
  const urlKey = ['url', 'link', 'bookUrl', 'href', 'id', 'bookId'].find((k) => k in obj);
  return {
    name: nameKey ? `${base}.${nameKey}` : '',
    bookUrl: urlKey ? `${base}.${urlKey}` : '',
    fields: Object.keys(obj),
  };
}

function detectJsonApi($, baseUrl, searchUrl, notes) {
  if (searchUrl) return null;
  // 1) 内联 JSON 数据块
  let embedded = null;
  $('script[type="application/json"],script[type="application/ld+json"]').each((_, el) => {
    if (embedded) return;
    try {
      const doc = JSON.parse($(el).html() || '');
      const arr = Array.isArray(doc) ? doc
        : (Array.isArray(doc.items) ? doc.items : Array.isArray(doc.data) ? doc.data
          : Array.isArray(doc.books) ? doc.books : Array.isArray(doc.list) ? doc.list : null);
      // 仅当内联数组确实像书单（含书名键与链接/ID 键）时才当 JSON 书单处理；
      // 否则 Nuxt/SSR 页面里的任意状态数组会把 HTML 书单页误判成 JSON 接口，跳过 CSS 提取。
      const first = arr && arr.length >= 2 ? arr.find((x) => x && typeof x === 'object' && !Array.isArray(x)) : null;
      if (first && jsonPathForObject(first).name && jsonPathForObject(first).bookUrl) embedded = { doc, arr };
    } catch (_) { /* ignore invalid json blocks */ }
  });
  if (embedded) {
    const fp = jsonPathForObject(embedded.arr[0]);
    const arrayKey = Array.isArray(embedded.doc) ? null
      : Object.keys(embedded.doc).find((k) => embedded.doc[k] === embedded.arr);
    const bookList = arrayKey ? `$.${arrayKey}[*]` : '$[*]';
    notes.push('页面包含结构化 JSON 书单数据，已生成 JSONPath 草稿（JSON 接口解析需客户端实测）');
    return {
      searchUrl: '',
      ruleSearch: {
        bookList,
        name: fp.name || '$.name',
        bookUrl: fp.bookUrl || '$.url',
        author: '$.author',
        intro: '$.intro',
      },
      jsonApi: true,
    };
  }
  // 2) 脚本中的 fetch / XHR API 端点（仅接受静态完整字符串，忽略动态拼接与静态资源/CDN 文件）
  const scripts = $('script').toArray().map((el) => $(el).html() || '').join('\n');
  const candidates = [
    ...scripts.matchAll(/fetch\(\s*["'`]([^"'`+${}]+)["'`]/gi),
    ...scripts.matchAll(/url\s*[:=]\s*["'`]([^"'`+${}]+)["'`]/gi),
    ...scripts.matchAll(/["'`]([^"'`\s]*(?:api|search|query|book|sou)[^"'`\s]*)["'`]/gi),
  ].map((m) => String(m[1] || '').trim())
    .map((u) => String(u || '').trim().replace(/\{\{?(?:key|keyword|page|search_term_string)\}?\}/g, '{{key}}'))
    .filter((u) => u && u.length <= 180
      && !STATIC_RES_RE.test(u) && !/(\.html?|\/admin\/|captcha|login|\.searchstart)/i.test(u)
      && /(api|search|query|sou)/i.test(u) && !/[?&].*=\s*$/.test(u)
      // 排除 JS 拼接表达式 / HTML 片段（含 + ; ( ) { } < > 等），只保留静态 URL 形态
      && /(?:^https?:\/\/|^\/)/i.test(u) && !/[+;{}()<>\s\\]/.test(u));
  const endpoint = (candidates.find((u) => /(?:\/api\/|\/search|\/query|\/sou|api=|search=|q=)/i.test(u)) || candidates[0] || '')
    .replace(/\{search_term_string\}/g, '{{key}}');
  if (endpoint) {
    let abs;
    try { abs = new URL(endpoint, baseUrl).toString(); } catch (_) { return null; }
    const keyField = /(?:q|keyword|key|word|search)=/.exec(abs)?.[0] || 'q=';
    const apiUrl = abs.includes('{{key}}') ? abs
      : (abs.includes('?') ? abs.replace(keyField, `${keyField}{{key}}`) : `${abs}?q={{key}}`);
    notes.push(`从页面脚本识别到疑似 JSON 接口 ${redactUrl(abs)}，已生成 API 草稿（需客户端实测确认请求参数与返回结构）`);
    return {
      searchUrl: `${apiUrl},${JSON.stringify({ headers: { Accept: 'application/json' } }, null, 2)}`,
      ruleSearch: { bookList: '$.data[*]||$.books[*]||$.list[*]', name: '$.name||$.title', bookUrl: '$.url||$.bookUrl', author: '$.author', intro: '$.intro' },
      jsonApi: true,
    };
  }
  return null;
}

function detectJsRendered($, notes) {
  const scripts = $('script').toArray().map((el) => $(el).html() || '').join('\n');
  if (/probe\.js|buid\s*=|反爬|验证页面|captcha|challenge/i.test(scripts) && $('body').text().trim().length < 80) {
    notes.push('站点返回反爬验证页（JS 探测脚本），静态提取无法解析；工具不绕过反爬校验，请提供站点搜索页 URL 或粘贴已有书源 JSON');
    return;
  }
  const signals = [];
  if (/fetch\s*\(|XMLHttpRequest|axios\./i.test(scripts)) signals.push('异步接口请求');
  if (/createElement\(\s*["']form|Vue|React|__NEXT_DATA__|id=["']root["']/i.test(scripts)) signals.push('前端框架渲染');
  if (signals.length) {
    notes.push(`页面存在${signals.join('、')}，搜索表单可能由 JS 动态渲染；静态提取未执行页面脚本，请手动填写 searchUrl 或提供站点 API 地址`);
  }
}

function scoreSelector($, candidates, keywords) {
  let best = null;
  let bestScore = 0;
  for (const sel of candidates) {
    const $els = $(sel);
    const count = $els.length;
    if (!count) continue;
    let score = Math.min(count, 5);
    const text = $els.first().text().trim();
    if (text && text.length <= 80) score += 2;
    if (keywords.some((kw) => sel.toLowerCase().includes(kw))) score += 3;
    if (best === null || score > bestScore) { best = sel; bestScore = score; }
  }
  return best;
}

function detectListStructure($, notes) {
  const generic = (sel) => ({ sel, bookList: `@css:${sel}:lt(10)`, name: 'tag.a@text', bookUrl: 'tag.a@href', label: sel });
  const candidates = [
    generic('div.book-list li'),
    generic('ul.book-list li'),
    generic('li.book-list'),
    generic('.search-result li'),
    generic('.result-list li'),
    generic('div.book-item'),
    generic('div.result-item'),
    generic('div.list-item'),
    generic('div.item'),
    generic('.book-li'),
    generic('.tt'),
    generic('.tjimg'),
    generic('.piclist-img'),
    { sel: 'tbody tr', bookList: '@css:tbody tr:lt(10)', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href', label: 'tbody tr' },
    generic('article'),
    generic('dl'),
    generic('ul li'),
  ];
  let best = null;
  let bestScore = -1;
  for (const c of candidates) {
    // 排除导航/页头/页脚里的菜单链接，避免把站点导航误当书单
    const $items = $(c.sel).filter((_, el) => !$(el).closest('nav,header,footer').length);
    if ($items.length < 3) continue;
    const withLink = $items.filter((_, el) => $(el).find('a[href]').length > 0).length;
    if (withLink < 2) continue;
    const texts = $items.slice(0, 10).map((_, el) => $(el).find('a[href]').first().text().trim()).get();
    const avgLen = texts.reduce((s, t) => s + t.length, 0) / Math.max(1, texts.length);
    const semantic = /book|result|search|list|item|novel|article/i.test(c.sel) ? 8 : 0;
    const score = Math.min(withLink, 10) * 2 + Math.min(avgLen, 20) + semantic - (c.sel === 'ul li' ? 4 : 0);
    if (score > bestScore) { bestScore = score; best = { c, withLink, total: $items.length }; }
  }
  if (best) {
    notes.push(`检测到列表结构 ${best.c.label}（${best.withLink}/${best.total} 项含链接）`);
    return best.c;
  }
  notes.push('未能自动识别列表结构，ruleSearch.bookList 为待编辑占位');
  return null;
}

/** 从导航/分类链接生成发现入口草稿（标题::URL 多行格式），识别页码时补 {{page}}。 */
function detectExplore($, baseUrl, notes) {
  const origin = (() => { try { return new URL(baseUrl).origin; } catch (_) { return ''; } })();
  const seen = new Set();
  const entries = [];
  $('a[href]').each((_, el) => {
    if (entries.length >= 6) return;
    const href = ($(el).attr('href') || '').trim();
    const text = ($(el).text() || '').trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!href || EXPLORE_EXCLUDE_RE.test(href) || !text || text.length > 20) return;
    if (!EXPLORE_LINK_RE.test(href + ' ' + text)) return;
    let u;
    try { u = new URL(href, baseUrl); } catch (_) { return; }
    if (!/^https?:$/.test(u.protocol) || (origin && u.origin !== origin)) return;
    u.hash = '';
    if (u.pathname === '/' && !u.search) return;
    const key = u.pathname.replace(/\/\d+(?=\/|$)/g, '/#') + u.search.replace(/=&?/g, '');
    if (seen.has(key)) return;
    seen.add(key);
    let url = u.toString();
    const qm = url.match(/([?&])(page|p|pg)=(\d+)(&|$)/i);
    if (qm) url = url.replace(qm[0], `${qm[1]}${qm[2]}={{page}}${qm[3] || ''}`);
    else {
      const pm = url.match(/\/((?:page|p)\/?)(\d+)(\/|$)/i);
      if (pm) url = url.replace(pm[0], `/${pm[1]}{{page}}${pm[2] || ''}`);
    }
    entries.push({ title: text, url });
  });
  if (entries.length < 2) return '';
  notes.push(`识别到 ${entries.length} 个分类/榜单入口，已生成 exploreUrl 与 ruleExplore 草稿（需校验微调）`);
  return entries.map((e) => `${e.title}::${e.url}`).join('\n');
}

function extractFromHtml(html, baseUrl, resp = {}, opts = {}) {
  if (opts.useTemplate !== false) {
    const tpl = matchTemplate(baseUrl);
    if (tpl) {
      return {
        draft: tpl.source,
        notes: [tpl.note],
        charset: detectCharset(cheerio.load(html, { xml: { decodeEntities: false } }), resp),
        title: tpl.source.bookSourceName,
        sourceUrl: redactUrl(baseUrl),
        template: tpl.id,
        jsonApi: false,
        formMethod: 'TEMPLATE',
      };
    }
  }
  const $ = cheerio.load(html, { xml: { decodeEntities: false } });
  const title = ($('title').first().text() || '').trim() || new URL(baseUrl).hostname;
  const notes = [];
  const charset = detectCharset($, resp);

  const form = detectSearchForm($, baseUrl, charset, notes);
  const searchUrl = detectPaginationFromHtml($, detectPagination(form.searchUrl, notes), notes);
  // 页面已有结构化 HTML 书单时优先按 CSS 选择器制作，避免把页面脚本里的接口字符串误判为 JSON 书单
  const picked = detectListStructure($, notes);
  const jsonApi = (searchUrl || picked) ? null : detectJsonApi($, baseUrl, searchUrl, notes);
  if (!searchUrl && !jsonApi) {
    if (!form.searchUrl) notes.push('未识别到搜索表单，请手动填写 searchUrl');
    detectJsRendered($, notes);
  }
  const exploreUrl = jsonApi ? '' : detectExplore($, baseUrl, notes);
  const exploreRule = (exploreUrl && picked) ? {
    bookList: picked.bookList, name: picked.name, bookUrl: picked.bookUrl,
    coverUrl: '', author: '', intro: '',
  } : {};
  const nameSel = jsonApi ? null : scoreSelector($, ['h1.book-title', 'h1', '.book-title', '#title', '.title'], ['title', 'book']);
  const tocSel = jsonApi ? null : scoreSelector($, ['a[href*="catalog"]', 'a[href*="目录"]', '.catalog a', '#catalog a', 'a[href*="mulu"]'], ['catalog', 'mulu']);
  const contentSel = jsonApi ? null : scoreSelector($, ['#content', '.content', '.chapter-content', '#chapter-content', '.read-content', 'article'], ['content']);
  if (nameSel) notes.push(`详情页书名候选：${nameSel}`);
  if (tocSel) notes.push(`目录入口候选：${tocSel}`);
  if (contentSel) notes.push(`正文容器候选：${contentSel}`);

  const draft = {
    bookSourceName: title,
    bookSourceUrl: baseUrl,
    bookSourceType: 0,
    bookSourceGroup: jsonApi ? 'JSON接口草稿' : '综合书源',
    bookSourceComment: '[网页提取草稿] ' + notes.join('；'),
    enabled: true,
    enabledExplore: Boolean(exploreUrl && picked),
    exploreUrl,
    enabledCookieJar: true,
    eventListener: false,
    customButton: false,
    weight: 0,
    customOrder: 0,
    lastUpdateTime: 0,
    respondTime: 180000,
    searchUrl: jsonApi ? jsonApi.searchUrl : searchUrl,
    ruleSearch: jsonApi ? jsonApi.ruleSearch : {
      bookList: picked ? picked.bookList : '@css:tbody tr:lt(10)',
      name: picked ? picked.name : 'tag.a@text',
      bookUrl: picked ? picked.bookUrl : 'tag.a@href',
      author: '',
      intro: '',
    },
    ruleBookInfo: { name: nameSel ? `@css:${nameSel}@text` : 'tag.title@text', intro: '', coverUrl: '', tocUrl: tocSel ? `@css:${tocSel}@href` : '' },
    ruleToc: { chapterList: '@css:a[href]', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
    ruleContent: { content: contentSel ? `@css:${contentSel}@text` : 'id.content@text||class.content@text' },
    ruleExplore: exploreRule,
  };
  return { draft, notes, charset, title, sourceUrl: redactUrl(baseUrl), jsonApi: Boolean(jsonApi && jsonApi.jsonApi), formMethod: form.formMethod };
}

async function extractFromInput({ url, html, useTemplate = true, signal = null } = {}) {
  if (html && String(html).trim()) {
    return extractFromHtml(String(html), url || 'https://example.com/', { charset: 'utf-8' }, { useTemplate });
  }
  if (!url) throw new Error('请提供网页 URL 或 HTML 内容');
  const resp = await httpGet(url, { timeoutMs: 10000, signal });
  if (!resp.ok) throw new Error(`目标网页返回 HTTP ${resp.status}`);
  return extractFromHtml(resp.body, resp.finalUrl, resp, { useTemplate });
}

module.exports = { extractFromHtml, extractFromInput, detectCharset, detectPagination, detectJsonApi, matchTemplate };
