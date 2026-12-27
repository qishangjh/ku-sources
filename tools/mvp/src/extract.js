'use strict';
/**
 * Static HTML -> single BookSource draft extractor (cheerio, no page JS execution).
 * Always returns an editable draft plus Chinese reasons; never silently fails.
 */
const cheerio = require('cheerio');
const { httpGet } = require('./fetch');
const { redactUrl } = require('./check');

function extractFromHtml(html, baseUrl, resp = {}) {
  const $ = cheerio.load(html, { xml: { decodeEntities: false } });
  const title = ($('title').first().text() || '').trim() || new URL(baseUrl).hostname;
  const notes = [];
  let searchUrl = '';
  let charset = resp.charset || 'utf-8';

  // 1) search form detection
  $('form').each((_, form) => {
    if (searchUrl) return;
    const $f = $(form);
    const inputs = $f.find('input').toArray();
    const kw = inputs.find((i) => /search|key|word|q|keyword/i.test(String(i.attribs.name || '') + ' ' + String(i.attribs.id || '')));
    if (!kw) return;
    const action = ($f.attr('action') || baseUrl).trim();
    const abs = new URL(action, baseUrl).toString();
    const method = ($f.attr('method') || 'GET').toUpperCase();
    const pname = kw.attribs.name || 'searchkeywords';
    if (method === 'POST') {
      searchUrl = `${abs},${JSON.stringify({ method: 'POST', body: `${pname}={{key}}` }, null, 2)}`;
    } else {
      searchUrl = abs.includes('?') ? `${abs}&${pname}={{key}}` : `${abs}?${pname}={{key}}`;
    }
    notes.push(`从搜索表单提取 searchUrl（参数 ${pname}）`);
  });

  // 2) list container heuristics
  const candidates = [
    { sel: 'tbody tr', bookList: '@css:tbody tr:lt(10)', name: 'tag.td.1@a@text||tag.a@text', bookUrl: 'tag.a@href' },
    { sel: 'ul li', bookList: '@css:ul li:lt(10)', name: 'tag.a@text', bookUrl: 'tag.a@href' },
    { sel: 'div.book-list li', bookList: '@css:div.book-list li:lt(10)', name: 'tag.a@text', bookUrl: 'tag.a@href' },
  ];
  let picked = null;
  for (const c of candidates) {
    const $items = $(c.sel);
    if ($items.length >= 3) {
      const withLink = $items.filter((_, el) => $(el).find('a[href]').length > 0).length;
      if (withLink >= 2) { picked = c; notes.push(`检测到列表结构 ${c.sel}（${withLink} 项含链接）`); break; }
    }
  }
  if (!picked) {
    notes.push('未能自动识别列表结构，ruleSearch.bookList 为待编辑占位');
  }
  if (/^gb/i.test(charset)) notes.push(`页面编码为 ${charset}，searchUrl 已附带 charset 选项`);
  if (!searchUrl) notes.push('未识别到搜索表单，请手动填写 searchUrl');

  const finalSearchUrl = searchUrl ? (/^gb/i.test(charset) ? `${searchUrl},${JSON.stringify({ charset }, null, 2)}` : searchUrl) : '';

  const draft = {
    bookSourceName: title,
    bookSourceUrl: baseUrl,
    bookSourceType: 0,
    bookSourceGroup: '综合书源',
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
    searchUrl: finalSearchUrl,
    ruleSearch: {
      bookList: picked ? picked.bookList : '@css:tbody tr:lt(10)',
      name: picked ? picked.name : 'tag.a@text',
      bookUrl: picked ? picked.bookUrl : 'tag.a@href',
      author: '',
      intro: '',
    },
    ruleBookInfo: { name: 'tag.title@text', intro: '', coverUrl: '', tocUrl: '' },
    ruleToc: { chapterList: '@css:a[href]', chapterName: 'tag.a@text', chapterUrl: 'tag.a@href' },
    ruleContent: { content: 'id.content@text||class.content@text' },
    ruleExplore: {},
  };
  return { draft, notes, charset, title, sourceUrl: redactUrl(baseUrl) };
}

async function extractFromInput({ url, html } = {}) {
  if (html && String(html).trim()) {
    return extractFromHtml(String(html), url || 'https://example.com/', { charset: 'utf-8' });
  }
  if (!url) throw new Error('请提供网页 URL 或 HTML 内容');
  const resp = await httpGet(url, { timeoutMs: 10000 });
  if (!resp.ok) throw new Error(`目标网页返回 HTTP ${resp.status}`);
  return extractFromHtml(resp.body, resp.finalUrl, resp);
}

module.exports = { extractFromHtml, extractFromInput };
