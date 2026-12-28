'use strict';
/**
 * P0 安全工程回归测试：
 *  恶意重定向 / 私网与回环 / IPv6 绕过 / DNS Rebinding / 超大响应体 / 错误 Content-Length /
 *  解压炸弹 / 脚本超时 / 资源消耗 / 文件系统越权 / 环境变量泄漏 / 网络访问越权 / 隔离进程权限
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const dnsPromises = require('node:dns/promises');
const zlib = require('node:zlib');
const {
  assertSafeUrl, resolvePinnedUrl, makePinnedLookup, isPublicIp, isMetadataAddress,
} = require('../src/urlGuard');
const { httpRequest, httpGet } = require('../src/fetch');
const { runJs, runJsAsync } = require('../src/jsSandbox');

/** 启动独立进程 mock server，避免 execFileSync/spawnSync 自锁。 */
function startMockServer(script) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' } });
    let buf = '';
    const done = (port) => resolve({ proc, port, kill: () => proc.kill('SIGKILL') });
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/PORT=(\d+)/);
      if (m) done(Number(m[1]));
    });
    proc.on('error', reject);
    proc.on('exit', (code) => { if (!/PORT=\d+/.test(buf)) reject(new Error('mock server 退出: ' + code)); });
  });
}

const MOCK_SERVER = `
const http = require('node:http');
const zlib = require('node:zlib');
const s = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  if (p === '/redirect') {
    res.writeHead(302, { Location: u.searchParams.get('to') || '/' });
    return res.end('redirect');
  }
  if (p === '/secret') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('SECRET_LOCAL_CONTENT');
  }
  if (p === '/flood') {
    // 无 Content-Length，分块持续发送，直到客户端断开
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Transfer-Encoding': 'chunked' });
    let sent = 0;
    const chunk = Buffer.alloc(64 * 1024, 'A');
    const pump = () => {
      if (res.destroyed || res.writableEnded) { console.log('SENT=' + sent); return; }
      if (sent > 32 * 1024 * 1024) { console.log('SENT=' + sent); return res.end(); }
      res.write(chunk, () => { sent += chunk.length; setImmediate(pump); });
    };
    pump();
    res.on('close', () => console.log('SENT=' + sent));
    return;
  }
  if (p === '/huge-cl') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '99999999' });
    return res.end('tiny');
  }
  if (p === '/lying-cl') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '5' });
    return res.end('X'.repeat(3 * 1024 * 1024));
  }
  if (p === '/bogus-cl') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': 'bogus' });
    return res.end('bogus-length-ok');
  }
  if (p === '/gzip-bomb') {
    const bomb = zlib.gzipSync(Buffer.alloc(10 * 1024 * 1024, 'Z'));
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Encoding': 'gzip' });
    return res.end(bomb);
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('ok');
});
s.listen(0, '127.0.0.1', () => console.log('PORT=' + s.address().port));
`;

// ===== 一、统一 URL 安全校验 =====

test('P0 私网与回环地址访问默认拒绝（含测试环境显式 allowPrivate=false 覆盖）', () => {
  const blocked = [
    'http://127.0.0.1/', 'http://127.255.255.254/', 'http://10.0.0.1/', 'http://172.16.0.1/',
    'http://172.31.255.254/', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/', 'http://0.0.0.0/', 'http://localhost/', 'http://foo.localhost/',
    'http://printer.local/', 'http://internal.example.internal/', 'http://2130706433/',
    'http://0x7f000001/', 'http://192.0.0.1/', 'http://224.0.0.1/', 'http://240.0.0.1/',
  ];
  for (const u of blocked) {
    assert.throws(() => assertSafeUrl(u, { allowPrivate: false }), /拒绝|仅允许/, u);
  }
  assert.equal(isPublicIp('8.8.8.8'), true);
  assert.equal(isPublicIp('169.254.169.254'), false);
});

test('P0 IPv6 地址绕过全面拒绝（mapped / compatible / ULA / link-local / 6to4 / NAT64）', () => {
  const blocked = [
    'http://[::1]/', 'http://[::]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/',
    'http://[fe80::1]/', 'http://[fec0::1]/', 'http://[ff02::1]/', 'http://[2001:db8::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[::ffff:169.254.169.254]/',
    'http://[::127.0.0.1]/', 'http://[2002:7f00:1::]/', 'http://[64:ff9b::7f00:1]/',
    'http://[fd00:ec2::254]/', 'http://[fd00:0ec2:0000:0000:0000:0000:0000:0254]/',
  ];
  for (const u of blocked) {
    assert.throws(() => assertSafeUrl(u, { allowPrivate: false }), /拒绝/, u);
  }
  assert.equal(assertSafeUrl('http://[2001:4860:4860::8888]/', { allowPrivate: false }).hostname, '[2001:4860:4860::8888]');
  assert.equal(isMetadataAddress('::ffff:169.254.169.254'), true);
  assert.equal(isMetadataAddress('fd00:ec2:0:0:0:0:0:254'), true);
});

test('P0 URL 协议限制仅 http/https，云元数据地址永不放行', () => {
  for (const u of ['file:///etc/passwd', 'gopher://127.0.0.1:6379/_INFO', 'ftp://example.com/', 'data:text/html,hi', 'javascript:alert(1)']) {
    assert.throws(() => assertSafeUrl(u, { allowPrivate: true }), /仅允许|非法/, u);
  }
  assert.equal(assertSafeUrl('https://example.com/book', { allowPrivate: false }).protocol, 'https:');
  for (const u of ['http://169.254.169.254/latest/meta-data/', 'http://metadata.google.internal/', 'http://[fd00:ec2::254]/', 'http://100.100.100.200/']) {
    assert.throws(() => assertSafeUrl(u, { allowPrivate: true }), /元数据/, u);
  }
});

test('P0 DNS 解析变化（Rebinding）：锁定首次地址，拒绝混合/后续私网解析', async () => {
  const original = dnsPromises.lookup;
  let answer = [{ address: '127.0.0.1', family: 4 }];
  dnsPromises.lookup = async () => answer;
  try {
    await assert.rejects(() => resolvePinnedUrl('http://rebind.example/', { allowPrivate: false }), /私网/);
    answer = [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }];
    await assert.rejects(() => resolvePinnedUrl('http://rebind.example/', { allowPrivate: false }), /私网/);
    answer = [{ address: '169.254.169.254', family: 4 }];
    await assert.rejects(() => resolvePinnedUrl('http://rebind.example/', { allowPrivate: true }), /元数据/);
    // 锁定后即使 DNS 再变化，pinnedLookup 仍返回首次地址
    answer = [{ address: '127.0.0.1', family: 4 }];
    const pinned = await resolvePinnedUrl('http://rebind.example/secret', { allowPrivate: true });
    answer = [{ address: '169.254.169.254', family: 4 }];
    const lookup = makePinnedLookup(pinned);
    const ip = await new Promise((resolve, reject) => lookup('rebind.example', {}, (e, a) => e ? reject(e) : resolve(a)));
    assert.equal(ip, '127.0.0.1');
  } finally { dnsPromises.lookup = original; }
});

// ===== 二、端到端 HTTP：重定向 / 响应体 / Content-Length =====

test('P0 恶意重定向：每次跳转重新校验并拒绝元数据、IPv6 回环与非 HTTP 协议', async (t) => {
  const mock = await startMockServer(MOCK_SERVER);
  t.after(mock.kill);
  const base = `http://127.0.0.1:${mock.port}`;
  const targets = [
    'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
    'http://[::1]/secret',
    'file:///etc/passwd',
    'http://metadata.google.internal/computeMetadata/v1/',
  ];
  for (const target of targets) {
    await assert.rejects(
      () => httpRequest(`${base}/redirect?to=${encodeURIComponent(target)}`, { allowPrivate: true, timeoutMs: 5000 }),
      /元数据|拒绝|仅允许/,
      target,
    );
  }
  // 默认策略下，公网/本机跳转到私网地址被拒绝
  assert.throws(() => assertSafeUrl(`${base}/secret`, { allowPrivate: false }), /私网/);
  // 合法跳转可正常工作并计数
  const ok = await httpRequest(`${base}/redirect?to=${encodeURIComponent(base + '/secret')}`, { allowPrivate: true, timeoutMs: 5000 });
  assert.equal(ok.ok, true);
  assert.equal(ok.body, 'SECRET_LOCAL_CONTENT');
  assert.equal(ok.redirectCount, 1);
});

test('P0 超大响应体：流式截止并销毁连接，不等待完整读取', async (t) => {
  const mock = await startMockServer(MOCK_SERVER);
  t.after(mock.kill);
  const started = Date.now();
  const r = await httpGet(`http://127.0.0.1:${mock.port}/flood`, { allowPrivate: true, timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 });
  const elapsed = Date.now() - started;
  assert.equal(r.truncated, true);
  assert.equal(r.bytes, 2 * 1024 * 1024);
  assert.equal(r.body.length, 2 * 1024 * 1024);
  assert.ok(elapsed < 6000, '应在达到上限后立即停止，而不是等到超时: ' + elapsed);
});

test('P0 错误 Content-Length：过大声明立即拒收，伪造过小声明由流控兜底，非法值忽略', async (t) => {
  const mock = await startMockServer(MOCK_SERVER);
  t.after(mock.kill);
  const base = `http://127.0.0.1:${mock.port}`;
  const huge = await httpGet(base + '/huge-cl', { allowPrivate: true, timeoutMs: 5000 });
  assert.equal(huge.truncated, true);
  assert.equal(huge.bytes, 0);
  // 伪造过小 Content-Length 且发送超额数据：HTTP 协议解析拒绝或流控截断，均不得无限读取
  try {
    const lying = await httpGet(base + '/lying-cl', { allowPrivate: true, timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 });
    assert.equal(lying.truncated, true);
    assert.ok(lying.bytes <= 2 * 1024 * 1024);
  } catch (e) {
    assert.match(e.message, /Parse Error|aborted|socket/i);
  }
  // 非法 Content-Length 由 HTTP 解析器直接拒绝，或忽略后按流控读取，均不得挂起
  try {
    const bogus = await httpGet(base + '/bogus-cl', { allowPrivate: true, timeoutMs: 5000 });
    assert.equal(bogus.body, 'bogus-length-ok');
  } catch (e) {
    assert.match(e.message, /Parse Error|Invalid character/i);
  }
});

test('P0 解压后大小限制：gzip 炸弹按解压后字节截止', async (t) => {
  const mock = await startMockServer(MOCK_SERVER);
  t.after(mock.kill);
  const r = await httpGet(`http://127.0.0.1:${mock.port}/gzip-bomb`, { allowPrivate: true, timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 });
  assert.equal(r.truncated, true);
  assert.ok(r.body.length <= 2 * 1024 * 1024);
});

// ===== 三、独立低权限沙箱 =====

test('P0 沙箱隔离：以 nobody 降权运行且未降级', { skip: process.platform === 'win32' ? 'Windows 无 nobody 降权（改用独立进程 + 权限模型 + 最小环境变量，元数据 reasons 保留 windows_no_setuid）' : false }, () => {
  const r = runJs('result = "isolated";', {});
  assert.equal(r.ok, true);
  assert.equal(r.value, 'isolated');
  assert.equal(r.isolation.isolated, true);
  assert.equal(r.isolation.degraded, false, '低权限隔离不得静默降级: ' + r.isolation.reasons.join(','));
  assert.equal(r.isolation.uid, 65534);
});

test('P0 脚本超时：死循环被隔离进程终止并给出明确诊断', async () => {
  const started = Date.now();
  const r = await runJsAsync('while (true) {}', { timeoutMs: 1000 });
  assert.equal(r.ok, false);
  assert.equal(r.errorKind, 'JS_SANDBOX_TIMEOUT');
  assert.ok(Date.now() - started < 6000);
});

test('P0 脚本资源消耗：内存/CPU 超限被隔离进程阻断，宿主不受影响', async () => {
  const r = await runJsAsync('let a=[]; while(true){ a.push(new Array(20000).fill("x")); }', { timeoutMs: 1500 });
  assert.equal(r.ok, false);
  assert.ok(['JS_SANDBOX_RESOURCE_LIMIT', 'JS_SANDBOX_TIMEOUT'].includes(r.errorKind), r.errorKind);
  assert.equal(runJs('result = 1 + 1;', {}).value, '2', '失控脚本不得影响后续沙箱调用');
});

test('P0 文件系统越权：不暴露 process/require/fs，构造器逃逸被阻断', () => {
  const cases = [
    'result = [typeof process, typeof require, typeof Buffer].join(",");',
    'try { result = process.mainModule.require("fs").readFileSync("/etc/passwd","utf8"); } catch(e) { result = "BLOCKED"; }',
    'try { result = ({}).constructor.constructor("return require(\\"fs\\").readFileSync(\\"/etc/passwd\\",\\"utf8\\")")(); } catch(e) { result = "BLOCKED:" + e.name; }',
  ];
  for (const code of cases) {
    const r = runJs(code, {});
    assert.equal(r.ok, true);
    assert.doesNotMatch(r.value, /root:|BLOCKED".*root:/);
    assert.ok(r.value === 'undefined,undefined,undefined' || r.value.startsWith('BLOCKED'), r.value);
  }
});

test('P0 脚本实测模式同样不暴露 process/require/fs 与宿主环境变量', () => {
  process.env.KU_SECURITY_CANARY = 'CANARY_SECRET_98765';
  try {
    const probe = runJs('result = [typeof process, typeof require, typeof globalThis.fetch].join(",");',
      { scriptProbe: true, baseUrl: 'https://site.test/' });
    assert.equal(probe.value, 'undefined,undefined,undefined');
    const r = runJs('(function(){ try { return String(({}).constructor.constructor("return process.env")()); } catch(e) { return "BLOCKED:" + e.name; } })()',
      { scriptProbe: true, baseUrl: 'https://site.test/' });
    assert.equal(r.ok, true);
    assert.equal(r.value, 'BLOCKED:EvalError');
    assert.doesNotMatch(r.value, /CANARY_SECRET_98765/);
    assert.doesNotMatch(JSON.stringify(r.events), /CANARY_SECRET_98765/);
  } finally { delete process.env.KU_SECURITY_CANARY; }
});

test('P0 环境变量泄漏：宿主敏感变量不进入隔离进程', () => {
  process.env.KU_SECURITY_CANARY = 'CANARY_SECRET_98765';
  try {
    const r = runJs('try { result = typeof process === "undefined" ? "NO_PROCESS" : JSON.stringify(process.env); } catch(e) { result = "BLOCKED"; }', {});
    assert.equal(r.value, 'NO_PROCESS');
    assert.doesNotMatch(JSON.stringify(r.events), /CANARY_SECRET_98765/);
  } finally { delete process.env.KU_SECURITY_CANARY; }
});

test('P0 网络访问越权：默认禁网；脚本实测仅允许受控白名单 HTTP', async (t) => {
  const mock = await startMockServer(MOCK_SERVER);
  t.after(mock.kill);
  const base = `http://127.0.0.1:${mock.port}`;
  // 默认只读：任何联网 API 拒绝
  const denied = runJs(`java.ajax("${base}/secret");`, { baseUrl: base + '/' });
  assert.equal(denied.ok, false);
  assert.equal(denied.errorKind, 'JS_SANDBOX_NETWORK_BLOCKED');
  // 脚本实测（隔离子进程）：私网与元数据由统一 worker 策略拒绝
  const r1 = runJs(`result = java.ajax("http://169.254.169.254/latest/meta-data/");`, { scriptProbe: true, baseUrl: 'https://site.test/', allowPrivate: true });
  assert.equal(r1.ok, false);
  assert.equal(r1.errorKind, 'JS_PROBE_NETWORK_ERROR');
  const r2 = runJs(`result = java.ajax("${base}/secret");`, { scriptProbe: true, baseUrl: 'https://site.test/', allowPrivate: false });
  assert.equal(r2.ok, false);
  assert.equal(r2.errorKind, 'JS_PROBE_NETWORK_ERROR');
  assert.ok(r2.events.some((e) => e.kind === 'script_http' && /私网/.test(e.error || '')), JSON.stringify(r2.events));
});

test('P0 异步隔离路径不阻塞宿主事件循环', async () => {
  let ticked = false;
  const task = runJsAsync('while(true){}', { timeoutMs: 1000 });
  await new Promise((r) => setTimeout(() => { ticked = true; r(); }, 80));
  assert.equal(ticked, true, '隔离脚本执行期间宿主定时器应正常触发');
  const r = await task;
  assert.equal(r.ok, false);
});

test('P0 默认安全策略：未设置开关时拒绝私网，环境开关也只放行 IPv4 回环且仍拒绝元数据', () => {
  const prev = process.env.KU_ALLOW_PRIVATE;
  try {
    delete process.env.KU_ALLOW_PRIVATE;
    assert.throws(() => assertSafeUrl('http://127.0.0.1/', {}), /拒绝|私网/);
    assert.throws(() => assertSafeUrl('http://10.0.0.1/', {}), /拒绝|私网/);
    process.env.KU_ALLOW_PRIVATE = '1';
    assert.equal(assertSafeUrl('http://127.0.0.1/', {}).hostname, '127.0.0.1');
    assert.throws(() => assertSafeUrl('http://10.0.0.1/', {}), /仅允许/);
    assert.throws(() => assertSafeUrl('http://169.254.169.254/', {}), /元数据/);
  } finally {
    if (prev === undefined) delete process.env.KU_ALLOW_PRIVATE;
    else process.env.KU_ALLOW_PRIVATE = prev;
  }
});

test('P0 宿主注入的函数/构造器不可逃逸到 process（默认模式）', () => {
  const cases = [
    'String(java.log.constructor("return process")())',
    'String(String.constructor("return process")())',
    'String(Object.constructor("return process")())',
    'String(({}).constructor.constructor("return process")())',
  ];
  for (const expr of cases) {
    const r = runJs(`result = (function(){ try { return ${expr}; } catch(e) { return "BLOCKED:" + e.name; } })()`, {});
    assert.equal(r.ok, true, expr);
    assert.match(r.value, /^BLOCKED:EvalError/, expr + ' => ' + r.value);
    assert.doesNotMatch(r.value, /\[object process\]/);
    assert.doesNotMatch(JSON.stringify(r.events), /\[object process\]/);
  }
});

test('P0 脚本实测模式宿主对象（Buffer/java/source/cache）构造器逃逸同样被阻断', () => {
  const cases = [
    'String(Buffer.constructor("return process")())',
    'String(java.ajax.constructor("return process")())',
    'String(source.getString.constructor("return process")())',
    'String(cache.get.constructor("return process")())',
  ];
  for (const expr of cases) {
    const r = runJs(`(function(){ try { return ${expr}; } catch(e) { return "BLOCKED:" + e.name + ":" + e.message; } })()`,
      { scriptProbe: true, baseUrl: 'https://site.test/' });
    assert.equal(r.ok, true, expr);
    assert.match(r.value, /^BLOCKED:EvalError:Code generation from strings disallowed/, expr + ' => ' + r.value);
    assert.doesNotMatch(JSON.stringify(r.events), /\[object process\]/);
  }
});
