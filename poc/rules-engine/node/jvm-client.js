'use strict';
/**
 * Node.js <-> JVM POC client (NDJSON over stdio).
 * All network requests emitted by the JVM (`java.ajax` / `java.post` / `org.jsoup.Jsoup.connect`)
 * are executed by Node through the existing production-safe layer: tools/mvp/src/fetch.js
 * (urlGuard SSRF checks, DNS pinning, redirect re-validation, 2 MiB streaming body limit).
 * The JVM never opens a socket itself.
 */
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const { httpRequest, MAX_BYTES } = require('../../../tools/mvp/src/fetch');
const { redactUrl } = require('../../../tools/mvp/src/urlGuard');

const DEFAULT_JAR = path.resolve(__dirname, '..', 'jvm', 'target', 'rules-engine-poc.jar');

function nowMs() { return Number(process.hrtime.bigint() / 1000000n); }

class JvmClient {
  constructor({ javaBin = 'java', jar = DEFAULT_JAR, xmx = '128m', allowPrivate = false, logger = null } = {}) {
    this.javaBin = javaBin;
    this.jar = jar;
    this.xmx = xmx;
    this.allowPrivate = allowPrivate === true;
    this.logger = logger;
    this.child = null;
    this.rl = null;
    this.ready = false;
    this.pending = new Map();
    this.seq = 0;
    this.chain = Promise.resolve();
    this.networkEvents = [];
    this.stderr = '';
    this.startupMs = null;
    this.exited = false;
  }

  async start() {
    if (!fs.existsSync(this.jar)) {
      throw new Error('JVM POC jar 不存在：' + this.jar + '（请先运行 poc/rules-engine/build-jvm.sh 或 mvn package）');
    }
    const t0 = nowMs();
    this.child = spawn(this.javaBin, [`-Xmx${this.xmx}`, '-jar', this.jar], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH || '/usr/bin:/bin' },
    });
    this.child.stderr.setEncoding('utf-8');
    this.child.stderr.on('data', (d) => { if (this.stderr.length < 8192) this.stderr += d; });
    this.child.on('exit', (code, signal) => {
      this.exited = true;
      const err = new Error(`JVM POC exited code=${code} signal=${signal}${this.stderr ? ' stderr=' + this.stderr.slice(0, 300) : ''}`);
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(err); }
      this.pending.clear();
    });
    this.rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    await new Promise((resolve, reject) => {
      const failTimer = setTimeout(() => reject(new Error('JVM POC 启动超时')), 15000);
      this.rl.on('line', (line) => {
        if (!line.trim()) return;
        let msg;
        try { msg = JSON.parse(line); } catch (_) { return; }
        if (msg.type === 'ready') {
          this.ready = true;
          this.startupMs = nowMs() - t0;
          this.javaVersion = msg.java || 'unknown';
          clearTimeout(failTimer);
          resolve();
          return;
        }
        if (msg.type === 'http_request') {
          this._handleHttpRequest(msg);
          return;
        }
        if (msg.type === 'result' && msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          p.resolve(msg);
        }
      });
      this.rl.on('close', () => {
        clearTimeout(failTimer);
        if (!this.ready) reject(new Error('JVM POC 未就绪即退出：' + this.stderr.slice(0, 300)));
      });
      this.child.on('error', (e) => { clearTimeout(failTimer); reject(e); });
    });
    return this;
  }

  async _handleHttpRequest(msg) {
    const reqId = msg.id;
    const req = msg.request || {};
    const started = nowMs();
    let response;
    try {
      const method = String(req.method || 'GET').toUpperCase();
      const resp = await httpRequest(String(req.url || ''), {
        method,
        body: req.body,
        headers: req.headers && typeof req.headers === 'object' ? req.headers : undefined,
        timeoutMs: Math.min(12000, Math.max(200, Number(req.timeoutMs) || 6000)),
        maxBytes: MAX_BYTES,
        // Never trust the JVM/script to widen network policy; only the Node caller controls test loopback mode.
        allowPrivate: this.allowPrivate,
      });
      response = {
        ok: resp.ok, status: resp.status, body: resp.body, finalUrl: resp.finalUrl,
        contentType: resp.contentType, bytes: resp.bytes, error: resp.ok ? '' : 'HTTP ' + resp.status,
      };
    } catch (e) {
      response = { ok: false, status: 0, body: '', finalUrl: String(req.url || ''), error: String(e.message || e).slice(0, 300) };
    }
    this.networkEvents.push({
      url: redactUrl(String(req.url || '')), method: String(req.method || 'GET'), status: response.status,
      ok: response.ok, error: response.error || '', elapsedMs: nowMs() - started, bytes: response.bytes || 0,
    });
    try {
      this.child.stdin.write(JSON.stringify({ type: 'http_response', id: reqId, response }) + '\n');
    } catch (_) { /* process exited */ }
  }

  request(payload, { timeoutMs = 20000 } = {}) {
    const run = () => new Promise((resolve, reject) => {
      if (this.exited) return reject(new Error('JVM POC 已退出'));
      const id = 'r' + (++this.seq);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('JVM POC 请求超时：' + JSON.stringify(payload).slice(0, 120)));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  async parseBatch(items) {
    const r = await this.request({ op: 'parseBatch', items }, { timeoutMs: 120000 });
    return r.results || [];
  }

  async evalRules(html, exprs, { baseUrl = '', json = null } = {}) {
    const payload = { op: 'eval', html, baseUrl, rules: exprs };
    if (json !== null && json !== undefined) payload.json = typeof json === 'string' ? json : JSON.stringify(json);
    const r = await this.request(payload);
    return r.results || [];
  }

  async evalOne(html, expr, { baseUrl = '', json = null } = {}) {
    const payload = { op: 'eval', html, baseUrl, expr };
    if (json !== null && json !== undefined) payload.json = typeof json === 'string' ? json : JSON.stringify(json);
    const r = await this.request(payload);
    return r.result;
  }

  async runJs(opts = {}) {
    const payload = { op: 'run', ...opts };
    return this.request(payload, { timeoutMs: Math.min(30000, (Number(opts.timeoutMs) || 3000) + 8000) });
  }

  rssKb() {
    try {
      const status = fs.readFileSync(`/proc/${this.child.pid}/status`, 'utf-8');
      const m = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
      return m ? Number(m[1]) : null;
    } catch (_) { return null; }
  }

  close() {
    try { this.rl && this.rl.close(); } catch (_) {}
    try { this.child && this.child.stdin.end(); } catch (_) {}
    try { this.child && this.child.kill('SIGTERM'); } catch (_) {}
  }
}

module.exports = { JvmClient, DEFAULT_JAR, nowMs };
