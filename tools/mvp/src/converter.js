'use strict';
/**
 * Legado JSON 书源 ↔ 异次元图源 纯函数互转（字段映射移植自 Tthfyth/source，MIT License）。
 * 范围：仅做规则字段映射，不宣称支持异次元图源抓取；转换结果只进编辑器，不自动写库。
 */
const RULE_MAP = {
  ruleSearch: {
    ruleSearchList: 'bookList', ruleSearchName: 'name', ruleSearchAuthor: 'author',
    ruleSearchKind: 'kind', ruleSearchLastChapter: 'lastChapter',
    ruleSearchCoverUrl: 'coverUrl', ruleSearchNoteUrl: 'bookUrl',
  },
  ruleBookInfo: {
    ruleBookName: 'name', ruleBookAuthor: 'author', ruleBookKind: 'kind',
    ruleBookLastChapter: 'lastChapter', ruleIntroduce: 'intro',
    ruleCoverUrl: 'coverUrl', ruleChapterUrl: 'tocUrl',
  },
  ruleToc: {
    ruleChapterUrlNext: 'nextTocUrl', ruleChapterList: 'chapterList',
    ruleChapterName: 'chapterName', ruleContentUrl: 'chapterUrl',
  },
  ruleContent: {
    ruleBookContent: 'content', ruleContentUrlNext: 'nextContentUrl',
  },
};

function cleanEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = cleanEmpty(v);
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = v;
  }
  return out;
}
function parseHeader(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  const s = String(raw).trim();
  if (s.startsWith('{')) { try { return JSON.parse(s); } catch (_) { return {}; } }
  const out = {};
  for (const line of s.split(/\r?\n/)) {
    const m = line.match(/^\s*([\w-]+)\s*:\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function ruleToYiciyuan(v) {
  return typeof v === 'string' ? v.trim().replace(/^@(css|json|xpath):/i, '') : '';
}
function ruleToLegado(v) { return typeof v === 'string' ? v.trim() : ''; }

function searchUrlToYiciyuan(url) {
  let s = String(url || '').trim();
  if (s.includes('searchKey') || s.includes('searchPage')) return s;
  const m = s.match(/^(.+?),\s*(\{.+\})$/s);
  if (m) {
    try {
      const cfg = JSON.parse(m[2]);
      if (String(cfg.method || '').toUpperCase() === 'POST' && cfg.body) {
        const body = String(cfg.body)
          .replace(/\{\{page-1\}\}/g, 'searchPage-1')
          .replace(/\{\{page\+1\}\}/g, 'searchPage+1')
          .replace(/\{\{page\}\}/g, 'searchPage')
          .replace(/\{\{key\}\}/g, 'searchKey');
        return `${m[1]}@post->${body}`;
      }
    } catch (_) { /* 退回普通占位符替换 */ }
  }
  return s.replace(/\{\{page-1\}\}/g, 'searchPage-1')
    .replace(/\{\{page\+1\}\}/g, 'searchPage+1')
    .replace(/\{\{page\}\}/g, 'searchPage')
    .replace(/\{\{key\}\}/g, 'searchKey');
}
function searchUrlToLegado(url) {
  let s = String(url || '').trim();
  if (s.includes('{{key}}') || s.includes('{{page}}')) return s;
  const m = s.match(/^(.+?)@post->(.+)$/i);
  if (m) {
    const body = m[2].replace(/searchPage-1/g, '{{page-1}}')
      .replace(/searchPage\+1/g, '{{page+1}}')
      .replace(/searchPage(?!-|\+)/g, '{{page}}')
      .replace(/searchKey/g, '{{key}}');
    return `${m[1]},{"method":"POST","body":"${body}"}`;
  }
  return s.replace(/searchPage-1/g, '{{page-1}}')
    .replace(/searchPage\+1/g, '{{page+1}}')
    .replace(/searchPage(?!-|\+)/g, '{{page}}')
    .replace(/searchKey/g, '{{key}}');
}
function exploreUrlToYiciyuan(url) {
  const s = String(url || '').trim();
  if (s.includes('searchPage')) return s;
  return s.replace(/\{\{page-1\}\}/g, 'searchPage-1')
    .replace(/\{\{page\+1\}\}/g, 'searchPage+1')
    .replace(/\{\{page\}\}/g, 'searchPage');
}
function exploreUrlToLegado(url) {
  const s = String(url || '').trim();
  if (s.includes('{{page}}')) return s;
  return s.replace(/searchPage-1/g, '{{page-1}}')
    .replace(/searchPage\+1/g, '{{page+1}}')
    .replace(/searchPage(?!-|\+)/g, '{{page}}');
}

function detectFormat(source) {
  if (!source || typeof source !== 'object') return 'unknown';
  if (source.ruleSearchUrl !== undefined || source.ruleSearchList !== undefined) return 'yiciyuan';
  if (source.ruleSearch !== undefined || source.searchUrl !== undefined) return 'legado';
  return 'unknown';
}

function legadoToYiciyuan(source) {
  if (detectFormat(source) === 'yiciyuan') return cleanEmpty({ ...source });
  const h = parseHeader(source.header);
  const out = {
    bookSourceUrl: source.bookSourceUrl || '',
    bookSourceName: source.bookSourceName || '',
    bookSourceGroup: source.bookSourceGroup || '',
    bookSourceType: '漫画',
    sourceRemark: source.bookSourceComment || '',
    enable: source.enabled !== false,
    serialNumber: source.customOrder || 0,
    weight: source.weight || 0,
    httpUserAgent: h['User-Agent'] || h['user-agent'] || '',
    loginUrl: source.loginUrl || '',
    ruleSearchUrl: searchUrlToYiciyuan(source.searchUrl),
    ruleFindUrl: exploreUrlToYiciyuan(source.exploreUrl),
    ruleBookUrlPattern: source.bookUrlPattern || '',
    header: source.header || '',
  };
  for (const [group, map] of Object.entries(RULE_MAP)) {
    for (const [yKey, lKey] of Object.entries(map)) out[yKey] = ruleToYiciyuan(source[group]?.[lKey]);
  }
  return cleanEmpty(out);
}

function yiciyuanToLegado(source) {
  if (detectFormat(source) === 'legado') return cleanEmpty({ ...source });
  const out = {
    bookSourceUrl: source.bookSourceUrl || '',
    bookSourceName: source.bookSourceName || '',
    bookSourceGroup: source.bookSourceGroup || '',
    bookSourceType: 2,
    bookSourceComment: source.sourceRemark || '',
    enabled: source.enable !== false,
    enabledExplore: Boolean(source.ruleFindUrl),
    customOrder: source.serialNumber || 0,
    weight: source.weight || 0,
    header: source.header || (source.httpUserAgent ? JSON.stringify({ 'User-Agent': source.httpUserAgent }) : ''),
    loginUrl: source.loginUrl || '',
    searchUrl: searchUrlToLegado(source.ruleSearchUrl),
    exploreUrl: exploreUrlToLegado(source.ruleFindUrl),
    bookUrlPattern: source.ruleBookUrlPattern || '',
    ruleContent: { imageStyle: 'FULL' },
  };
  for (const [group, map] of Object.entries(RULE_MAP)) {
    const nested = {};
    for (const [yKey, lKey] of Object.entries(map)) nested[lKey] = ruleToLegado(source[yKey]);
    out[group] = nested;
  }
  // 异次元搜索与发现共用规则
  out.ruleExplore = { ...out.ruleSearch };
  return cleanEmpty(out);
}

/** 自动检测并转换；仅支持图源（bookSourceType=2 / '漫画'），幂等且失败不抛异常。 */
function convertSource(source) {
  const fromFormat = detectFormat(source);
  if (fromFormat === 'unknown') return { success: false, fromFormat, toFormat: 'unknown', error: '无法识别书源格式' };
  const isImage = fromFormat === 'yiciyuan'
    || (typeof source.bookSourceType === 'number' && source.bookSourceType === 2)
    || (typeof source.bookSourceType === 'string' && ['漫画', '图片', 'comic', 'image'].includes(source.bookSourceType.toLowerCase()));
  if (!isImage) {
    return { success: false, fromFormat, toFormat: fromFormat, error: '仅支持图片/漫画类型书源转换（bookSourceType=2）' };
  }
  return {
    success: true, fromFormat,
    toFormat: fromFormat === 'legado' ? 'yiciyuan' : 'legado',
    result: fromFormat === 'legado' ? legadoToYiciyuan(source) : yiciyuanToLegado(source),
  };
}

module.exports = { convertSource, detectFormat, legadoToYiciyuan, yiciyuanToLegado };
