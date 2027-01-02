'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { httpGet, __debugHostLocks } = require('../src/fetch');

test('不同根域可并发；同一根域严格 1 并发且间隔 ≥1000ms', async (t) => {
  const stats = { A: { active: 0, peak: 0 }, B: { active: 0, peak: 0 }, overlap: 0, globalActive: 0 };
  const makeServer = (key) => http.createServer((_req, res) => {
    const s = stats[key];
    s.active++; s.peak = Math.max(s.peak, s.active);
    stats.globalActive++;
    if (stats.globalActive > 1) stats.overlap++;
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>ok</body></html>');
      s.active--; stats.globalActive--;
    }, 80);
  });
  const srvA = makeServer('A');
  const srvB = makeServer('B');
  await Promise.all([new Promise((r) => srvA.listen(0, '127.0.0.1', r)), new Promise((r) => srvB.listen(0, '127.0.0.1', r))]);
  t.after(() => Promise.all([new Promise((r) => srvA.close(r)), new Promise((r) => srvB.close(r))]));
  const urlA = `http://127.0.0.1:${srvA.address().port}/`;
  const urlB = `http://127.0.0.1:${srvB.address().port}/`;
  const started = Date.now();
  const out = await Promise.all([
    httpGet(urlA), httpGet(urlA), httpGet(urlA),
    httpGet(urlB), httpGet(urlB), httpGet(urlB),
  ]);
  const elapsed = Date.now() - started;
  assert.equal(out.length, 6);
  assert.ok(out.every((r) => r.ok));
  assert.equal(stats.A.peak, 1, '同根域 A 不得并发');
  assert.equal(stats.B.peak, 1, '同根域 B 不得并发');
  assert.ok(stats.overlap > 0, '不同根域应实际并发重叠');
  assert.ok(elapsed < 4000, '并发应明显快于逐条串行 6 次（约 6 秒）');
});


test('同域排队等待不消耗自身超时：健康站点 300ms + 1500ms 超时，同域并发 3 个全部成功', async (t) => {
  const server = http.createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>ok</body></html>');
    }, 300);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const out = await Promise.all([
    httpGet(url, { timeoutMs: 1500 }),
    httpGet(url, { timeoutMs: 1500 }),
    httpGet(url, { timeoutMs: 1500 }),
  ]);
  assert.equal(out.length, 3);
  for (const r of out) assert.equal(r.ok, true, '同域排队等待不应计入自身超时');
  assert.ok(out.every((r) => r.status === 200));
});

test('403 重试也走同域槽位：两次请求间隔 ≥1000ms', async (t) => {
  const times = [];
  const server = http.createServer((_req, res) => {
    times.push(Date.now());
    res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>forbidden</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const r = await httpGet(url, { timeoutMs: 8000 });
  assert.equal(r.status, 403);
  assert.equal(r.retryCount, 1);
  assert.equal(times.length, 2, '403 应重试一次');
  assert.ok(times[1] - times[0] >= 950, `重试间隔应 ≥1000ms，实际 ${times[1] - times[0]}ms`);
});

test('跨域重定向的每一跳也走目标域同域锁与间隔', async (t) => {
  const bTimes = [];
  let bActive = 0;
  let bPeak = 0;
  const b = http.createServer((_req, res) => {
    bActive += 1;
    bPeak = Math.max(bPeak, bActive);
    bTimes.push(Date.now());
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>target</body></html>');
      bActive -= 1;
    }, 50);
  });
  await new Promise((r) => b.listen(0, '127.0.0.1', r));
  const bPort = b.address().port;
  const makeRedirect = () => http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${bPort}/target` });
    res.end();
  });
  const a1 = makeRedirect();
  const a2 = makeRedirect();
  await Promise.all([
    new Promise((r) => a1.listen(0, '127.0.0.1', r)),
    new Promise((r) => a2.listen(0, '127.0.0.1', r)),
  ]);
  t.after(() => Promise.all([
    new Promise((r) => b.close(r)),
    new Promise((r) => a1.close(r)),
    new Promise((r) => a2.close(r)),
  ]));
  const [r1, r2] = await Promise.all([
    httpGet(`http://127.0.0.1:${a1.address().port}/`, { timeoutMs: 8000 }),
    httpGet(`http://127.0.0.1:${a2.address().port}/`, { timeoutMs: 8000 }),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(bPeak, 1, '重定向目标域必须同域 1 并发');
  assert.equal(bTimes.length, 2);
  assert.ok(bTimes[1] - bTimes[0] >= 950, `重定向跳间隔应 ≥1000ms，实际 ${bTimes[1] - bTimes[0]}ms`);
});

test('同域锁在请求结束后释放且不残留 hostLocks 条目', async (t) => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>ok</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const url = `http://127.0.0.1:${server.address().port}/`;
  await httpGet(url, { timeoutMs: 5000 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(__debugHostLocks().locks, 0, '请求结束后 hostLocks 不应残留条目');
});

test('同 host 顺序请求复用 keep-alive 连接（不再每次重新握手）', async (t) => {
  let connections = 0;
  const body = '<html></html>';
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(Buffer.byteLength(body)) });
    res.end(body);
  });
  server.on('connection', () => { connections += 1; });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const r1 = await httpGet(url, { timeoutMs: 5000 });
  const r2 = await httpGet(url, { timeoutMs: 5000 });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(connections, 1, '同 host 两次请求应复用同一条 keep-alive 连接');
});
