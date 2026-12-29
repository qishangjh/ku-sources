'use strict';
/**
 * 可选「第二引擎对照」适配器（FanhuaAwA/legado reader-core）。
 * 契约：外部 CLI 读取临时目录中的单条 Legado JSON 书源，输出一行 JSON：
 *   {"status":"passed|failed","sample_count":>0,"output_preview":"...","elapsed_ms":123}
 * 安全边界：只读导出源 JSON 到临时目录，绝不触碰 sources/、reports/、library.sqlite；
 * 不接管 ENABLE 门禁，空结果（sample_count=0）一律不计命中。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { assertNoPlaintextSecrets } = require('../mvp/src/prompt');

function resolveBinary() {
  const bin = process.env.KU_FANHUA_BIN || path.join(__dirname, 'bin', 'legado-reader');
  return fs.existsSync(bin) ? bin : null;
}
function available() {
  const bin = resolveBinary();
  return { available: Boolean(bin), bin: bin || null, reason: bin ? null : '对照引擎未安装（设置 KU_FANHUA_BIN 指向 reader-core CLI）' };
}
/** 按 sample_count>0 判定真实命中，规避上游空结果假阳性（实测 15/40）。 */
function isRealHit(out) {
  return Boolean(out && String(out.status).toLowerCase() === 'passed' && Number(out.sample_count) > 0);
}

function runComparison(source, { timeoutMs = 10000 } = {}) {
  const bin = resolveBinary();
  if (!bin) return Promise.resolve({ available: false, ...available(), sample_count: 0, real_hit: false });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ku-sidecar-'));
  const file = path.join(dir, crypto.randomBytes(6).toString('hex') + '.json');
  const serialized = JSON.stringify(source);
  try { assertNoPlaintextSecrets(serialized, { allowRuleTokens: true }); }
  catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return Promise.reject(e); }
  fs.writeFileSync(file, serialized, 'utf8');
  const started = Date.now();
  return new Promise((resolve) => {
    // Windows 无法直接执行带 #!/bin/sh shebang 的脚本，按 shebang 交给 sh 解释
    const child = (process.platform === 'win32' && /\.(sh|bash)$/i.test(bin))
      ? spawn('sh', [bin.split(path.sep).join('/'), file.split(path.sep).join('/')], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } })
      : spawn(bin, [file], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
    let stdout = '', stderr = '', done = false;
    const finish = (payload) => {
      if (done) return;
      done = true;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      resolve(payload);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (_) {}
      finish({ available: true, status: 'timeout', error: '对照引擎超时', sample_count: 0, real_hit: false, elapsed_ms: Date.now() - started });
    }, Math.max(1000, Number(timeoutMs) || 10000));
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d).slice(0, 500); });
    child.on('error', (e) => {
      clearTimeout(timer);
      finish({ available: true, status: 'error', error: String(e.message || e), sample_count: 0, real_hit: false, elapsed_ms: Date.now() - started });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let parsed = null;
      try { parsed = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).pop() || 'null'); } catch (_) {}
      if (!parsed || typeof parsed !== 'object') {
        return finish({ available: true, status: 'error', error: (stderr || '对照引擎输出不是合法 JSON').slice(0, 200), sample_count: 0, real_hit: false, elapsed_ms: Date.now() - started });
      }
      const out = {
        available: true, status: String(parsed.status || 'unknown'),
        sample_count: Number(parsed.sample_count) || 0,
        output_preview: String(parsed.output_preview || '').slice(0, 200),
        elapsed_ms: Number(parsed.elapsed_ms) || Date.now() - started,
        exit_code: code,
      };
      out.real_hit = isRealHit(out);
      finish(out);
    });
  });
}

module.exports = { available, isRealHit, runComparison };
