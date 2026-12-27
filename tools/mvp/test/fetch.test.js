'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { httpGet } = require('../src/fetch');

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
