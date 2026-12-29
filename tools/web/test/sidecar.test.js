'use strict';
/** Phase 4：第二引擎对照契约（只读、空结果不计命中、绝不接管 ENABLE） */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server');
const { LibraryStore } = require('../../db/store');
const { available, isRealHit, runComparison } = require('../../sidecar/fanhua-adapter');

const source = {
  bookSourceName: '对照测试源', bookSourceUrl: 'https://example.com', bookSourceType: 0,
  searchUrl: 'https://example.com/s?q={{key}}',
  ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
  ruleBookInfo: { name: 'h1@text', tocUrl: 'a@href' },
  ruleToc: { chapterList: '.ch a', chapterName: 'text', chapterUrl: 'href' },
  ruleContent: { content: '#content@text' },
};

test('空结果假阳性一律不计命中，无二进制时优雅降级', async (t) => {
  assert.equal(isRealHit({ status: 'passed', sample_count: 0 }), false);
  assert.equal(isRealHit({ status: 'passed', sample_count: 3 }), true);
  assert.equal(isRealHit({ status: 'failed', sample_count: 3 }), false);
  const prev = process.env.KU_FANHUA_BIN;
  delete process.env.KU_FANHUA_BIN;
  t.after(() => { if (prev === undefined) delete process.env.KU_FANHUA_BIN; else process.env.KU_FANHUA_BIN = prev; });
  assert.equal(available().available, false);
  const r = await runComparison(source);
  assert.equal(r.available, false);
  assert.equal(r.real_hit, false);
});

test('mock 第二引擎：仅补充证据，sample_count=0 的 passed 不采信，不写库', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ku-fh-mock-'));
  const bin = path.join(dir, 'mock-reader.sh');
  const stdoutFile = path.join(dir, 'out.json');
  fs.writeFileSync(stdoutFile, JSON.stringify({ status: 'passed', sample_count: 5, output_preview: '命中 5 条' }));
  fs.writeFileSync(bin, `#!/bin/sh\ncat "${stdoutFile}"\n`, { mode: 0o755 });
  const prev = process.env.KU_FANHUA_BIN;
  process.env.KU_FANHUA_BIN = bin;
  t.after(() => {
    if (prev === undefined) delete process.env.KU_FANHUA_BIN; else process.env.KU_FANHUA_BIN = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const store = new LibraryStore(':memory:', { autoBackup: false });
  const web = createServer(store, { logger: () => {} });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise((r) => web.close(r)); store.close?.(); });
  const port = web.address().port;
  const call = (body) => fetch(`http://127.0.0.1:${port}/api/debug/compare`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => r.json());

  const real = await call({ source });
  assert.equal(real.code, 0, JSON.stringify(real.error));
  assert.equal(real.data.saved_to_library, false);
  assert.equal(real.data.enable_written, false);
  assert.equal(real.data.secondary.real_hit, true);
  assert.equal(real.data.secondary_evidence_only, true);
  assert.equal(real.data.union_hit, true);
  assert.equal(store.stats().total, 0);

  // 空结果假阳性：passed 但 sample_count=0 不得计命中
  fs.writeFileSync(stdoutFile, JSON.stringify({ status: 'passed', sample_count: 0, output_preview: '' }));
  const empty = await call({ source });
  assert.equal(empty.data.secondary.real_hit, false);
  assert.equal(empty.data.secondary_evidence_only, false);
  assert.equal(empty.data.union_hit, false);
});
