'use strict';
/** Local deterministic mock site for both engine routes (loopback only). */
const http = require('node:http');

function htmlPage(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

function createMockSite() {
  const state = { requests: [], bigBytes: 3 * 1024 * 1024 };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    state.requests.push({ method: req.method, path: u.pathname + u.search, cookie: req.headers.cookie || '', ua: req.headers['user-agent'] || '' });
    const base = `http://127.0.0.1:${server.address().port}`;
    if (u.pathname === '/search') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(htmlPage('搜索', '<ul class="result-list"><li><a href="/book/1">斗破苍穹-天蚕土豆</a></li><li><a href="/book/2">第二本</a></li></ul>'));
      return;
    }
    if (u.pathname === '/api/search') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        code: 0,
        data: { list: [{ id: 101, title: 'JSON书名', author: '作者甲', bookUrl: base + '/book/1', tocUrl: base + '/toc/1' }] },
      }));
      return;
    }
    if (u.pathname === '/api/toc') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ code: 0, data: { chapters: [{ id: 1, title: 'JSON第一章' }, { id: 2, title: 'JSON第二章' }] } }));
      return;
    }
    if (u.pathname === '/book/1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(htmlPage('详情', '<div class="info"><h1>斗破苍穹</h1><a class="toc-link" href="/toc/1">目录</a></div><div class="intro">这里是简介</div>'));
      return;
    }
    if (u.pathname === '/toc/1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(htmlPage('目录', '<div id="chapters"><a href="/chapter/1">第一章 陨落的天才</a><a href="/chapter/2">第二章 修习</a></div>'));
      return;
    }
    if (u.pathname === '/chapter/1') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(htmlPage('正文', '<div id="content"><p>正文第一段，来自本地 mock 站点。</p><p>正文第二段，用于双引擎对照。</p></div>'));
      return;
    }
    if (u.pathname === '/echo') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ method: req.method, query: Object.fromEntries(u.searchParams.entries()), path: u.pathname }));
      return;
    }
    if (u.pathname === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      const chunk = Buffer.alloc(64 * 1024, 'A');
      for (let i = 0; i < 48; i++) res.write(chunk); // 3 MiB > 2 MiB limit
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });
  return { server, state };
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

module.exports = { createMockSite, listen, closeServer };
