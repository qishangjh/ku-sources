'use strict';
/** Phase 1 口径收紧回归：成功基线三分口径、筛选互斥、导出依据拆解与 40 条质量基准一致性 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server');
const { LibraryStore, SEED_DB } = require('../../db/store');

const PUBLIC = path.join(__dirname, '..', 'public');
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => server.close(resolve));
async function req(port, method, pathname, body) {
  const resp = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: resp.status, data: await resp.json() };
}

test('Phase 1：成功基线三分口径严格互斥且合计一致', async (t) => {
  const store = new LibraryStore(SEED_DB, { allowSeed: true });
  const web = createServer(store, { logger: () => {} });
  const port = await listen(web);
  t.after(async () => { await close(web); store.close?.(); });

  const list = await req(port, 'GET', '/api/library');
  assert.equal(list.status, 200);
  const s = list.data.stats;
  const items = list.data.items;

  // 三类成功依据 + 诊断异常互斥且完备
  assert.equal(s.successful_local + s.successful_client + s.successful_baseline + s.successful_diagnostic, s.successful);
  assert.equal(s.successful, 248);
  assert.equal(s.successful_diagnostic, 0);
  assert.equal(s.successful_local, 248, '只有本地四链实测通过的才计入 confirmed');
  assert.equal(s.successful_client, 0, '客户端标签成功源已全部重新实测，不再以客户端标签作为成功依据');
  assert.equal(s.successful - s.successful_diagnostic, 248, '无复测异常的成功基线才是主统计数字');

  // 每条记录的 success_basis 与 diagnostic 一致性
  const byBasis = {};
  for (const x of items) {
    if (x.successful) {
      byBasis[x.success_basis] = (byBasis[x.success_basis] || 0) + 1;
      assert.equal(x.success_basis === 'baseline_protected', Boolean(x.diagnostic), '#%d 诊断标记与依据不一致', x.id);
    } else {
      assert.equal(x.diagnostic, null, '#%d 非成功基线不应携带诊断异常', x.id);
    }
  }
  assert.equal(byBasis.local_four_pass, s.successful_local);
  assert.equal(byBasis.client_evidence || 0, s.successful_client);
  assert.equal(byBasis.imported_baseline || 0, s.successful_baseline);
  assert.equal(byBasis.baseline_protected || 0, s.successful_diagnostic);

  // 导出成功仍保留全部受保护基线，但显式披露依据拆解
  const exported = await req(port, 'POST', '/api/library/export', { scope: 'successful' });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.count, 248);
  assert.deepEqual(exported.data.basis, {
    local_four_pass: 248,
    client_evidence: 0,
    imported_baseline: 0,
    diagnostic_protected: 0,
  });
});

test('Phase 1：筛选收敛到无异常基线，并保留 confirmed / baseline / diagnostic 三个可核对入口', () => {
  const utils = fs.readFileSync(path.join(PUBLIC, 'js', 'utils.js'), 'utf8');
  const lib = fs.readFileSync(path.join(PUBLIC, 'js', 'library.js'), 'utf8');
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const filterJs = fs.readFileSync(path.join(__dirname, '..', 'filter.js'), 'utf8');
  assert.match(utils, /key: 'success', label: '成功基线（无复测异常）'/);
  assert.match(utils, /key: 'baseline', label: '全部成功基线/);
  assert.match(utils, /key: 'confirmed', label: '本地实测通过/);
  assert.match(filterJs, /if \(key === 'success'\) return item\.successful === true && !item\.diagnostic;/);
  assert.match(filterJs, /if \(key === 'confirmed'\) return item\.success_basis === 'local_four_pass';/);
  assert.match(lib, /const ok = \(state\.stats\.successful \?\?/, '统计卡主数字排除复测异常');
  assert.match(html, /成功基线（无复测异常）/);
  assert.match(lib, /复测异常.*另计/, '导出与统计脚注明确复测异常单列');
});
