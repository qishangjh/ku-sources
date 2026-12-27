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

const KW_FIELD_RE = /(search|key|word|kw|q|keyword|query|sousuo|搜索|关键词)/i;
const PAGINATION_RE = /([?&])(page|p|pg|nowpage|currentpage)=(\d+)(?:&|$)/i;
const PAGINATION_PATH_RE = /\/(page|p)\/(\d+)(?:\/|$)/i;
const JSON_API_RE = /["'`]([^"'`\s]*(?:api|search|query|book|sou)[^"'`\s]*)["'`]/i;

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
    const kw = inputs.find((i) => KW_FIELD_RE.test(
      [i.attribs.name, i.attribs.id, i.attribs.placeholder, i.attribs.type].filter(Boolean).join(' ')
    ));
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
      if (arr && arr.length && typeof arr[0] === 'object') embedded = { doc, arr };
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
  // 2) 脚本中的 fetch / XHR API 端点（仅接受静态完整字符串，忽略动态拼接）
  const scripts = $('script').toArray().map((el) => $(el).html() || '').join('\n');
  const endpoint = (scripts.match(/fetch\(\s*["'`]([^"'`+${}]+)["'`]/i)
    || scripts.match(/url\s*[:=]\s*["'`]([^"'`+${}]+)["'`]/i)
    || scripts.match(JSON_API_RE) || [])[1] || '';
  if (endpoint && /(api|search|query|sou)/i.test(endpoint) && !/[?&].*=\s*$/.test(endpoint)) {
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
  const candidates = [
    { sel: 'div.book-list li', bookList: '@css:div.book-list li:lt(10)', name: 'tag.a@text', bookUrl: 'tag.a@href', label: 'div.book-list li' },
    { sel: 'ul.book-list li', bookList: '@css:ul.book-list li:lt(10)', name: 'tag.a@text', bookUrl: 'tag.a@href', label: 'ul.book-list li' },
    { sel: 'tbody tr', bookList: '@css:tbody tr:lt(10)', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href', label: 'tbody tr' },
    { sel: 'ul li', bookList: '@css:ul li:lt(10)', name: 'tag.a@text', bookUrl: 'tag.a@href', label: 'ul li' },
    { sel: 'div.list-item', bookList: '@css:div.list-item:lt(10)', name: 'tag.a@text', bookUrl: 'tag.a@href', label: 'div.list-item' },
  ];
  for (const c of candidates) {
    const $items = $(c.sel);
    if ($items.length >= 3) {
      const withLink = $items.filter((_, el) => $(el).find('a[href]').length > 0).length;
      if (withLink >= 2) {
        notes.push(`检测到列表结构 ${c.label}（${withLink}/${$items.length} 项含链接）`);
        return c;
      }
    }
  }
  notes.push('未能自动识别列表结构，ruleSearch.bookList 为待编辑占位');
  return null;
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
  const jsonApi = detectJsonApi($, baseUrl, searchUrl, notes);
  if (!searchUrl && !jsonApi) {
    if (!form.searchUrl) notes.push('未识别到搜索表单，请手动填写 searchUrl');
    detectJsRendered($, notes);
  }

  const picked = jsonApi ? null : detectListStructure($, notes);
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
    enabledExplore: false,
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
    ruleExplore: {},
  };
  return { draft, notes, charset, title, sourceUrl: redactUrl(baseUrl), jsonApi: Boolean(jsonApi && jsonApi.jsonApi), formMethod: form.formMethod };
}

async function extractFromInput({ url, html, useTemplate = true } = {}) {
  if (html && String(html).trim()) {
    return extractFromHtml(String(html), url || 'https://example.com/', { charset: 'utf-8' }, { useTemplate });
  }
  if (!url) throw new Error('请提供网页 URL 或 HTML 内容');
  const resp = await httpGet(url, { timeoutMs: 10000 });
  if (!resp.ok) throw new Error(`目标网页返回 HTTP ${resp.status}`);
  return extractFromHtml(resp.body, resp.finalUrl, resp, { useTemplate });
}

module.exports = { extractFromHtml, extractFromInput, detectCharset, detectPagination, detectJsonApi, matchTemplate };
