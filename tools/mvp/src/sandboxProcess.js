'use strict';
/**
 * 独立低权限沙箱进程启动器（同步 IPC，兼容 Legado 同步脚本语义）。
 * 隔离措施：
 *  - 独立 Node 子进程；以 nobody(65534) 降权运行（以 root 启动时）
 *  - 最小环境变量（仅 PATH，不继承宿主凭据/配置）
 *  - 独立空 cwd + Node 权限模型只读白名单（--experimental-permission / --allow-fs-read）
 *  - ulimit CPU 时间 / 文件大小 / 文件描述符 / 栈，--max-old-space-size 内存上限
 *  - --no-experimental-fetch 关闭内置 fetch；--frozen-intrinsics 冻结内置原型
 *  - stdin 传 JSON payload、stdout 限长返回；CPU/墙钟/输出任一超限即杀进程
 * 注意：未使用 seccomp / 网络 namespace，隔离残余风险见安全报告。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');

const IS_WIN = process.platform === 'win32';
const WORKER = path.join(__dirname, 'sandboxWorker.js');
const MVP_ROOT = path.resolve(__dirname, '..');
const SANDBOX_UID = 65534;
const SANDBOX_GID = 65534;
// P0-3：真实语料 jsLib 最大 1.42 MB（番茄小说），提高 payload 上限以容纳并给出精确诊断，
// 不静默截断；同步提高堆上限，CPU/墙钟/输出/文件描述符限制保持不变。
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
// 与 sandboxWorker.js 的 LRU 容量保持一致；父进程镜像 worker 侧访问顺序以判断 hash 是否仍命中
const JSLIB_CACHE_MAX = 4;
const MAX_OUTPUT_BYTES = 512 * 1024;
const MEMORY_MB = 256;

/**
 * 隔离子进程环境变量：POSIX 仅 PATH；Windows 额外保留 SystemRoot/SystemDrive/TEMP（系统库加载必需），
 * 仍不继承宿主凭据、配置与其他敏感变量。
 */
function sandboxEnv() {
  if (!IS_WIN) return { PATH: '/usr/bin:/bin' };
  const env = { PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || 'C:\\Windows' };
  for (const k of ['SystemDrive', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT']) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return env;
}

let cachedNodeBin = null;

/** 检查二进制及所有父目录是否对 world 可执行（root 的 accessSync 会绕过权限位）。 */
function worldExecutable(file) {
  try {
    const st = fs.statSync(file);
    if (!(st.mode & 0o001)) return false;
    let dir = path.dirname(path.resolve(file));
    while (true) {
      const d = fs.statSync(dir);
      if (!(d.mode & 0o005)) return false;
      const parent = path.dirname(dir);
      if (parent === dir) return true;
      dir = parent;
    }
  } catch (_) { return false; }
}

/** 若宿主 node 位于 /root 等不可被 nobody 访问的路径，复制一份到公共临时目录复用。 */
function lowPrivilegeNode() {
  if (IS_WIN) return process.execPath; // Windows 无 nobody 降权，直接使用宿主 node
  if (cachedNodeBin && worldExecutable(cachedNodeBin)) return cachedNodeBin;
  if (worldExecutable(process.execPath) && process.getuid?.() !== 0) {
    cachedNodeBin = process.execPath;
    return cachedNodeBin;
  }
  const digest = crypto.createHash('sha256').update(process.execPath).digest('hex').slice(0, 12);
  const dir = path.join(os.tmpdir(), 'ku-sandbox-runtime');
  const target = path.join(dir, 'node-' + digest);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    if (!fs.existsSync(target)) {
      fs.copyFileSync(process.execPath, target);
      fs.chmodSync(target, 0o755);
    }
    cachedNodeBin = target;
  } catch (_) {
    cachedNodeBin = process.execPath;
  }
  return cachedNodeBin;
}

function prepareCwd() {
  const cwd = path.join(os.tmpdir(), 'ku-sandbox-cwd');
  try { fs.mkdirSync(cwd, { recursive: true, mode: 0o755 }); } catch (_) {}
  return cwd;
}

function buildCommand(payload, timeoutMs) {
  const nodeBin = lowPrivilegeNode();
  const cpuSecs = Math.max(1, Math.ceil(timeoutMs / 1000));
  const flags = [
    '--no-warnings=ExperimentalWarning',
    '--no-experimental-fetch',
    '--frozen-intrinsics',
    '--disallow-code-generation-from-strings',
    '--max-old-space-size=' + MEMORY_MB,
    // sandboxWorker 的受控 java.ajax 需同步调用 scriptHttpWorker（统一 urlGuard 策略）；
    // 该标志允许启动子进程，逃逸残余风险见安全报告，配合 nobody/最小 env/只读 fs/ulimit 收敛
    '--allow-child-process',
    '--experimental-permission',
    '--allow-fs-read=' + path.dirname(nodeBin),
    '--allow-fs-read=' + MVP_ROOT,
  ];
  // Windows 无 /bin/sh 与 ulimit：直接启动 node 子进程，资源上限由 --max-old-space-size 与墙钟超时约束
  if (IS_WIN) return { command: nodeBin, args: [...flags, WORKER], nodeBin };
  // 通过 /bin/sh 设置 POSIX ulimit，再 exec 真正的 node 进程；参数经 "$@" 传递，无 shell 注入
  const shellArgs = [
    '-c',
    `ulimit -t ${cpuSecs}; ulimit -f 1024; ulimit -n 128; ulimit -s 4096; exec "$@"`,
    'sh', nodeBin, ...flags, WORKER,
  ];
  return { command: '/bin/sh', args: shellArgs, nodeBin };
}

/** 同步执行不可信脚本；返回与 runJs 一致的结果结构 + isolation 元数据。 */
function runInIsolatedProcess(payload, timeoutMs = 8000) {
  const diagnostics = [];
  const input = JSON.stringify(payload || {});
  if (Buffer.byteLength(input) > MAX_PAYLOAD_BYTES) {
    return { ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '脚本输入超过大小上限' }], errorKind: 'JS_SANDBOX_PAYLOAD_LIMIT', isolation: { isolated: true, degraded: true, reasons: ['payload_too_large'] } };
  }
  const { command, args, nodeBin } = buildCommand(payload, timeoutMs);
  const canDropPrivileges = typeof process.getuid === 'function' && process.getuid() === 0 && worldExecutable(nodeBin);
  if (!canDropPrivileges) {
    diagnostics.push(IS_WIN ? 'windows_no_setuid' : (process.getuid?.() === 0 ? 'node_binary_not_world_executable' : 'not_root_no_setuid'));
  }
  const opts = {
    input,
    encoding: 'utf-8',
    timeout: Math.max(1000, timeoutMs + 1500),
    maxBuffer: MAX_OUTPUT_BYTES,
    cwd: prepareCwd(),
    env: sandboxEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(canDropPrivileges ? { uid: SANDBOX_UID, gid: SANDBOX_GID } : {}),
  };
  let r;
  try { r = spawnSync(command, args, opts); }
  catch (e) {
    return { ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '隔离进程启动失败: ' + String(e.message || e).slice(0, 160) }], errorKind: 'JS_SANDBOX_ISOLATION_ERROR', isolation: { isolated: false, degraded: true, reasons: ['spawn_failed'] } };
  }
  return interpretResult(r, canDropPrivileges, [...diagnostics]);
}

function interpretResult(r, canDropPrivileges, diagnostics) {
  // Windows 无 setuid 降权能力，属于平台固有差异（独立进程 + 权限模型 + 最小环境变量隔离），
  // 不是运行时隔离降级；reasons 仍如实保留 windows_no_setuid 供审计。
  const degradationReasons = diagnostics.filter((d) => d !== 'windows_no_setuid');
  const isolation = {
    isolated: true,
    uid: canDropPrivileges ? SANDBOX_UID : process.getuid?.() ?? null,
    degraded: degradationReasons.length > 0,
    reasons: diagnostics,
    timedOut: r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM' || r.signal === 'SIGKILL',
    killedByResourceLimit: r.signal === 'SIGXCPU' || r.status === 137,
  };
  if (r.error || isolation.timedOut || isolation.killedByResourceLimit) {
    const reason = r.error?.code === 'ETIMEDOUT' ? '隔离进程执行超时/资源超限'
      : ('隔离进程异常终止: ' + (r.error?.message || r.signal || r.status));
    return { ok: false, value: '', events: [{ kind: 'sandbox_error', reason }], errorKind: 'JS_SANDBOX_TIMEOUT', isolation };
  }
  if (r.status !== 0) {
    const stderrText = String(r.stderr || '');
    const resource = /out of memory|heap limit|SIGXCPU|Aborted/i.test(stderrText) || r.status === 134 || r.signal === 'SIGABRT';
    return {
      ok: false, value: '',
      events: [{ kind: 'sandbox_error', reason: (resource ? '隔离进程资源超限: ' : '隔离进程退出码 ' + r.status + ': ') + stderrText.slice(0, 160) }],
      errorKind: resource ? 'JS_SANDBOX_RESOURCE_LIMIT' : 'JS_SANDBOX_ISOLATION_ERROR',
      isolation,
    };
  }
  try {
    const out = JSON.parse(String(r.stdout || '{}'));
    const events = Array.isArray(out.events) ? out.events : [];
    if (out.errorKind === 'JS_SANDBOX_TIMEOUT') events.push({ kind: 'sandbox_error', reason: '脚本执行超时（隔离进程）' });
    // Windows 平台没有 nobody 降权（以独立进程 + 权限模型 + 最小环境变量隔离），属于平台固有差异而非异常降级：
    // 元数据仍如实标记 degraded/reasons，但不往每次脚本求值的日志里刷降级事件。
    const platformOnlyDegraded = IS_WIN && diagnostics.length === 1 && diagnostics[0] === 'windows_no_setuid';
    if (isolation.degraded && !platformOnlyDegraded) events.push({ kind: 'sandbox_isolation_degraded', reasons: isolation.reasons });
    return { ok: out.ok === true, value: out.value ?? '', events, errorKind: out.errorKind || (out.ok ? null : 'JS_SANDBOX_ERROR'), isolation, sharedVars: out.sharedVars };
  } catch (_) {
    return { ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '隔离进程输出解析失败（可能超出输出上限）' }], errorKind: 'JS_SANDBOX_OUTPUT_LIMIT', isolation };
  }
}

/** 一次性异步隔离进程（常驻池不可用时的回退路径）。 */
function runInIsolatedProcessAsyncOnce(payload, timeoutMs = 8000) {
  const diagnostics = [];
  const input = JSON.stringify(payload || {});
  if (Buffer.byteLength(input) > MAX_PAYLOAD_BYTES) {
    return Promise.resolve({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '脚本输入超过大小上限' }], errorKind: 'JS_SANDBOX_PAYLOAD_LIMIT', isolation: { isolated: true, degraded: true, reasons: ['payload_too_large'] } });
  }
  const { command, args, nodeBin } = buildCommand(payload, timeoutMs);
  const canDropPrivileges = typeof process.getuid === 'function' && process.getuid() === 0 && worldExecutable(nodeBin);
  if (!canDropPrivileges) {
    diagnostics.push(IS_WIN ? 'windows_no_setuid' : (process.getuid?.() === 0 ? 'node_binary_not_world_executable' : 'not_root_no_setuid'));
  }
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: prepareCwd(),
        env: sandboxEnv(),
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(canDropPrivileges ? { uid: SANDBOX_UID, gid: SANDBOX_GID } : {}),
      });
    } catch (e) {
      return resolve({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '隔离进程启动失败: ' + String(e.message || e).slice(0, 160) }], errorKind: 'JS_SANDBOX_ISOLATION_ERROR', isolation: { isolated: false, degraded: true, reasons: ['spawn_failed'] } });
    }
    let stdout = '';
    let stderr = '';
    let killed = false;
    const timer = setTimeout(() => { killed = true; child.kill('SIGKILL'); }, Math.max(1000, timeoutMs + 1500));
    child.stdout.setEncoding('utf-8');
    child.stderr.setEncoding('utf-8');
    child.stdout.on('data', (d) => { if (stdout.length < MAX_OUTPUT_BYTES * 2) stdout += d; });
    child.stderr.on('data', (d) => { if (stderr.length < 4096) stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '隔离进程错误: ' + e.message }], errorKind: 'JS_SANDBOX_ISOLATION_ERROR', isolation: { isolated: false, degraded: true, reasons: ['spawn_error'] } }); });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve(interpretResult({ status, signal, error: killed ? Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) : null, stdout, stderr }, canDropPrivileges, [...diagnostics]));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/**
 * 常驻低权限 worker 池：校验会话内复用同一批隔离进程，避免每次脚本求值都支付 node 启动开销。
 * 每个 worker 仍以 nobody + 最小 env + 权限模型运行，每次求值在 worker 内新建 vm context。
 */
const RESIDENT_MAX = Math.max(1, Math.min(16, Number(process.env.KU_SANDBOX_WORKERS) || 8));
const RESIDENT_IDLE_TTL_MS = 60 * 1000;
const resident = { idle: [], waiters: [], total: 0, all: new Set() };

function residentIsolation(worker) {
  const degradationReasons = worker.diagnostics.filter((d) => d !== 'windows_no_setuid');
  return {
    isolated: true,
    uid: worker.canDropPrivileges ? SANDBOX_UID : (typeof process.getuid === 'function' ? process.getuid() : null),
    degraded: degradationReasons.length > 0,
    reasons: worker.diagnostics.slice(),
    timedOut: false,
    killedByResourceLimit: false,
  };
}

function finalizeResidentResult(worker, raw) {
  const out = raw && typeof raw === 'object' ? raw : {};
  const events = Array.isArray(out.events) ? out.events.slice() : [];
  const isolation = residentIsolation(worker);
  const platformOnlyDegraded = IS_WIN && worker.diagnostics.length === 1 && worker.diagnostics[0] === 'windows_no_setuid';
  if (isolation.degraded && !platformOnlyDegraded) events.push({ kind: 'sandbox_isolation_degraded', reasons: isolation.reasons });
  return {
    ok: out.ok === true,
    value: out.value ?? '',
    events,
    errorKind: out.errorKind || (out.ok ? null : 'JS_SANDBOX_ERROR'),
    isolation,
    sharedVars: out.sharedVars,
  };
}

function spawnResidentWorker() {
  const { command, args, nodeBin } = buildCommand({}, 1000);
  const canDropPrivileges = typeof process.getuid === 'function' && process.getuid() === 0 && worldExecutable(nodeBin);
  const diagnostics = [];
  if (!canDropPrivileges) diagnostics.push(IS_WIN ? 'windows_no_setuid' : (process.getuid?.() === 0 ? 'node_binary_not_world_executable' : 'not_root_no_setuid'));
  const child = spawn(command, [...args, '--resident'], {
    cwd: prepareCwd(),
    env: sandboxEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(canDropPrivileges ? { uid: SANDBOX_UID, gid: SANDBOX_GID } : {}),
  });
  const worker = { child, pending: new Map(), buffer: '', stderr: '', closed: false, canDropPrivileges, diagnostics, idleTimer: null, seq: 0, killReason: null, jsLibHashes: new Map() };
  resident.total += 1;
  resident.all.add(worker);
  child.stdout.setEncoding('utf-8');
  child.stderr.setEncoding('utf-8');
  child.stderr.on('data', (d) => { if (worker.stderr.length < 4096) worker.stderr += d; });
  child.stdin.on('error', () => {});
  child.stdout.on('data', (chunk) => {
    worker.buffer += chunk;
    let idx;
    while ((idx = worker.buffer.indexOf('\n')) >= 0) {
      const line = worker.buffer.slice(0, idx);
      worker.buffer = worker.buffer.slice(idx + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { continue; }
      const p = worker.pending.get(msg.id);
      if (!p) continue;
      worker.pending.delete(msg.id);
      clearTimeout(p.timer);
      p.resolve(msg.result || {});
    }
  });
  const onGone = (info = {}) => {
    if (worker.closed) return;
    worker.closed = true;
    if (worker.idleTimer) { clearTimeout(worker.idleTimer); worker.idleTimer = null; }
    const i = resident.idle.indexOf(worker);
    if (i >= 0) resident.idle.splice(i, 1);
    resident.all.delete(worker);
    resident.total = Math.max(0, resident.total - 1);
    const code = info.code ?? null;
    const signal = info.signal ?? null;
    let errorKind = 'JS_SANDBOX_ISOLATION_ERROR';
    let reason = '隔离进程异常终止';
    if (worker.killReason === 'timeout' || signal === 'SIGXCPU' || code === 137
        || ((signal === 'SIGKILL' || signal === 'SIGTERM') && worker.killReason !== 'idle')) {
      errorKind = 'JS_SANDBOX_TIMEOUT';
      reason = '隔离进程执行超时/资源超限';
    } else if (code === 134 || signal === 'SIGABRT' || /out of memory|heap limit|SIGXCPU|Aborted/i.test(worker.stderr)) {
      errorKind = 'JS_SANDBOX_RESOURCE_LIMIT';
      reason = '隔离进程资源超限';
    } else if (info.err) {
      reason = '隔离进程错误: ' + info.err.message;
    } else if (signal || code !== null) {
      reason = '隔离进程异常终止: ' + (signal || code);
    }
    for (const [, p] of worker.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason }], errorKind });
    }
    worker.pending.clear();
    drainWaiters();
  };
  child.on('error', (e) => onGone({ err: e }));
  child.on('close', (code, signal) => onGone({ code, signal }));
  return worker;
}

function refWorker(worker, on) {
  try {
    if (!worker || !worker.child) return;
    const fn = on ? 'ref' : 'unref';
    if (typeof worker.child[fn] === 'function') worker.child[fn]();
    for (const stream of [worker.child.stdin, worker.child.stdout, worker.child.stderr]) {
      if (stream && typeof stream[fn] === 'function') stream[fn]();
    }
  } catch (_) {}
}

function takeIdleWorker() {
  const w = resident.idle.pop();
  if (w && w.idleTimer) { clearTimeout(w.idleTimer); w.idleTimer = null; }
  if (w) refWorker(w, true);
  return w;
}

function drainWaiters() {
  while (resident.waiters.length) {
    let w = takeIdleWorker();
    if (!w && resident.total < RESIDENT_MAX) {
      try { w = spawnResidentWorker(); } catch (_) { w = null; }
    }
    if (!w) break;
    const resolve = resident.waiters.shift();
    resolve(w);
  }
}

function acquireWorker() {
  return new Promise((resolve) => {
    let w = takeIdleWorker();
    if (!w && resident.total < RESIDENT_MAX) {
      try { w = spawnResidentWorker(); } catch (_) { w = null; }
    }
    if (w) return resolve(w);
    if (resident.waiters.length >= 64) return resolve(null);
    resident.waiters.push(resolve);
    drainWaiters();
  });
}

function releaseWorker(worker) {
  if (!worker || worker.closed) return;
  if (resident.waiters.length) {
    const resolve = resident.waiters.shift();
    resolve(worker);
    return;
  }
  worker.idleTimer = setTimeout(() => {
    worker.idleTimer = null;
    worker.killReason = 'idle';
    try { worker.child.kill('SIGKILL'); } catch (_) {}
  }, RESIDENT_IDLE_TTL_MS);
  if (worker.idleTimer.unref) worker.idleTimer.unref();
  resident.idle.push(worker);
  // 空闲 worker 不阻止父进程退出（进程退出钩子会统一清理子进程）
  refWorker(worker, false);
}

async function runResident(payload, timeoutMs) {
  const worker = await acquireWorker();
  if (!worker) return null;
  const jsLibHash = payload && typeof payload.jsLib === 'string' && payload.jsLib
    ? crypto.createHash('sha1').update(payload.jsLib).digest('hex')
    : null;
  const sendOnce = () => new Promise((resolve) => {
    const id = String(++worker.seq) + '-' + crypto.randomBytes(4).toString('hex');
    const timer = setTimeout(() => {
      worker.pending.delete(id);
      worker.killReason = 'timeout';
      try { worker.child.kill('SIGKILL'); } catch (_) {}
      resolve({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '隔离进程执行超时/资源超限' }], errorKind: 'JS_SANDBOX_TIMEOUT', __timeout: true });
    }, Math.max(1000, timeoutMs + 1500));
    worker.pending.set(id, { resolve, timer });
    // jsLib 按内容 hash 在常驻 worker 侧缓存：同一 worker 只需首次传输（1.4MB），后续仅传 hash
    let outgoing = payload;
    let sentFullJsLib = false;
    if (jsLibHash) {
      const hit = worker.jsLibHashes.has(jsLibHash);
      if (hit) {
        // 镜像 worker 侧 LRU：命中后移到队尾
        worker.jsLibHashes.delete(jsLibHash);
        worker.jsLibHashes.set(jsLibHash, true);
        outgoing = { ...payload, jsLib: undefined, jsLibHash };
      } else {
        outgoing = { ...payload, jsLibHash };
        sentFullJsLib = true;
      }
    }
    try {
      worker.child.stdin.write(JSON.stringify({ id, payload: outgoing }) + '\n');
      if (sentFullJsLib) {
        worker.jsLibHashes.set(jsLibHash, true);
        while (worker.jsLibHashes.size > JSLIB_CACHE_MAX) worker.jsLibHashes.delete(worker.jsLibHashes.keys().next().value);
      }
    } catch (e) {
      if (sentFullJsLib) worker.jsLibHashes.delete(jsLibHash);
      clearTimeout(timer);
      worker.pending.delete(id);
      resolve({ ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '隔离进程写入失败: ' + String(e.message || e).slice(0, 120) }], errorKind: 'JS_SANDBOX_ISOLATION_ERROR' });
    }
  });
  let raw = await sendOnce();
  // worker 侧缓存缺失（LRU 不同步/进程刚重启）时重发完整 jsLib 重试一次，保证脚本环境一致
  if (raw && raw.jsLibMiss === true && jsLibHash && !worker.closed) {
    worker.jsLibHashes.delete(jsLibHash);
    raw = await sendOnce();
  }
  const timedOut = raw && raw.__timeout === true;
  const out = finalizeResidentResult(worker, raw);
  if (timedOut) out.isolation.timedOut = true;
  if (!worker.closed && !timedOut) releaseWorker(worker);
  return out;
}

/** 非阻塞异步隔离调用：优先复用常驻 worker 池，池不可用时回退一次性隔离进程。 */
async function runInIsolatedProcessAsync(payload, timeoutMs = 8000) {
  const input = JSON.stringify(payload || {});
  if (Buffer.byteLength(input) > MAX_PAYLOAD_BYTES) {
    return { ok: false, value: '', events: [{ kind: 'sandbox_error', reason: '脚本输入超过大小上限' }], errorKind: 'JS_SANDBOX_PAYLOAD_LIMIT', isolation: { isolated: true, degraded: true, reasons: ['payload_too_large'] } };
  }
  const residentResult = await runResident(payload, timeoutMs);
  if (residentResult) return residentResult;
  return runInIsolatedProcessAsyncOnce(payload, timeoutMs);
}

process.on('exit', () => {
  for (const w of resident.all) {
    try { w.child.kill('SIGKILL'); } catch (_) {}
  }
});

module.exports = { runInIsolatedProcess, runInIsolatedProcessAsync, lowPrivilegeNode, SANDBOX_UID, SANDBOX_GID, MAX_OUTPUT_BYTES };
