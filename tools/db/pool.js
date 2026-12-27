'use strict';
/**
 * 轻量并发池：不同根域并行校验，同一根域仍由 fetch.js 的 RootThrottle 严格串行 ≥1000ms。
 * 仅控制同时运行的任务数，不改变任何安全边界或脱敏断言。
 */
async function mapWithConcurrency(items, limit, worker, signal = null) {
  const list = Array.isArray(items) ? items : [];
  const size = Math.max(1, Math.min(8, Number(limit) || 1));
  const results = new Array(list.length);
  const skipped = Symbol('skipped');
  let cursor = 0;
  async function run() {
    while (cursor < list.length && !signal?.aborted) {
      const idx = cursor++;
      try {
        results[idx] = await worker(list[idx], idx);
      } catch (e) {
        results[idx] = { error: String(e.message || e).slice(0, 160) };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, () => run()));
  return results.filter((r) => r !== skipped && r !== undefined && r !== null);
}

module.exports = { mapWithConcurrency };
