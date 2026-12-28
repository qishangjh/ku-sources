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

/** 非阻塞异步版本的隔离进程调用，供 checkSource 使用，避免阻塞 Web 事件循环。 */
function runInIsolatedProcessAsync(payload, timeoutMs = 8000) {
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

module.exports = { runInIsolatedProcess, runInIsolatedProcessAsync, lowPrivilegeNode, SANDBOX_UID, SANDBOX_GID, MAX_OUTPUT_BYTES };
