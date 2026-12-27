'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mapWithConcurrency } = require('../pool');

test('并发池限制并发度、保序返回且单任务异常不中断', async () => {
  let active = 0;
  let peak = 0;
  const items = Array.from({ length: 9 }, (_, i) => i);
  const results = await mapWithConcurrency(items, 3, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 10));
    active--;
    if (n === 4) throw new Error('单条失败');
    return n * 2;
  });
  assert.equal(peak, 3);
  assert.equal(results.length, 9);
  assert.equal(results[3], 6);
  assert.match(results[4].error, /单条失败/);
  assert.equal(results[8], 16);
});

test('并发池对非法并发数做安全收敛', async () => {
  const r = await mapWithConcurrency([1], 999, (n) => n + 1);
  assert.deepEqual(r, [2]);
});
