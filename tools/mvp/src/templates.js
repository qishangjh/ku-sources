'use strict';
/**
 * 站点提取模板库（P2 首个条目，源于仓库实测样例）。
 * 命中已知站点时优先使用已验证规则，避免静态 HTML 猜测造成正文规则失配；
 * 模板只提供规则草稿，仍须经过完整分层校验，且 @js: 发现页依旧标 needs_client_test。
 */
const fs = require('node:fs');
const path = require('node:path');

const EXAMPLES_DIR = path.resolve(__dirname, '..', 'examples');

function loadExample(name) {
  return JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, name), 'utf-8'));
}

const SITE_TEMPLATES = [
  {
    id: 'jjwxc-mobile',
    name: '晋江文学城（手机版）',
    match: (url) => /jjwxc\.net/i.test(String(url || '')),
    load: () => loadExample('jjwxc-source.json'),
    note: '命中站点模板「晋江文学城（手机版）」：规则来自仓库实测样例（搜索/发现/详情/目录/正文五列全通，发现页 @js: 在只读沙箱内求值）',
  },
  {
    id: 'qidian-mobile',
    name: '起点中文网（手机版）',
    match: (url) => /qidian\.com/i.test(String(url || '')),
    load: () => loadExample('qidian-source.json'),
    note: '命中站点模板「起点中文网（手机版）」：PC 端返回反爬验证页，改用公开移动版静态入口 m.qidian.com（不绕过反爬），搜索/详情/目录/正文均为已验证规则',
  },
];

function matchTemplate(url) {
  const found = SITE_TEMPLATES.find((t) => t.match(url));
  if (!found) return null;
  const source = JSON.parse(JSON.stringify(found.load()));
  source.bookSourceUrl = source.bookSourceUrl || url;
  return { id: found.id, name: found.name, source, note: found.note };
}

module.exports = { SITE_TEMPLATES, matchTemplate };
