'use strict';
/** 常驻沙箱 worker 的 jsLib 按 hash 缓存：同 jsLib 复用不串值，切换 jsLib 结果仍正确。 */
const test = require('node:test');
const assert = require('node:assert');
const { runJsAsync } = require('../src/jsSandbox');

test('常驻 worker 复用 jsLib 缓存：相同 jsLib 多次求值结果正确', async () => {
  const lib = "function greet(n){return 'hi '+n}";
  const base = { scriptProbe: false, jsLib: lib, source: {}, baseUrl: 'https://x/', key: 'k', page: 1, result: 'r' };
  const r1 = await runJsAsync('greet(1)', base);
  const r2 = await runJsAsync('greet(2)', base);
  assert.equal(r1.ok, true);
  assert.equal(r1.value, 'hi 1');
  assert.equal(r2.ok, true);
  assert.equal(r2.value, 'hi 2');
});

test('常驻 worker 切换不同 jsLib 时结果不串', async () => {
  const base = { scriptProbe: false, source: {}, baseUrl: 'https://x/', key: 'k', page: 1, result: 'r' };
  const a = await runJsAsync('tag(1)', { ...base, jsLib: "function tag(n){return 'A'+n}" });
  const b = await runJsAsync('tag(1)', { ...base, jsLib: "function tag(n){return 'B'+n}" });
  const a2 = await runJsAsync('tag(2)', { ...base, jsLib: "function tag(n){return 'A'+n}" });
  assert.equal(a.value, 'A1');
  assert.equal(b.value, 'B1');
  assert.equal(a2.value, 'A2');
});

test('常驻 worker 超过缓存容量淘汰后复用旧 jsLib 仍正确（父/子 LRU 同步）', async () => {
  const base = { scriptProbe: false, source: {}, baseUrl: 'https://x/', key: 'k', page: 1, result: 'r' };
  const lib = (tag) => `function tag(n){return '${tag}'+n}`;
  for (const tag of ['A', 'B', 'C', 'D', 'E', 'F']) {
    const r = await runJsAsync('tag(1)', { ...base, jsLib: lib(tag) });
    assert.equal(r.ok, true, `jsLib ${tag} 应执行成功`);
    assert.equal(r.value, tag + '1');
  }
  // 最早进入缓存的 A/B 已被 LRU 淘汰：再次请求必须重新下发完整 jsLib，不能静默在缺失环境下执行
  for (const tag of ['A', 'B', 'C', 'F']) {
    const r = await runJsAsync('tag(2)', { ...base, jsLib: lib(tag) });
    assert.equal(r.ok, true, `复用 jsLib ${tag} 应执行成功`);
    assert.equal(r.value, tag + '2');
  }
});
