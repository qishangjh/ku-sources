'use strict';
/** TASK-C：Node 规则引擎兼容性补强（真实语料高频 API，逐项对照上游语义，不伪造结果） */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { runJsCore } = require('../src/jsRuntimeCore');

const ctx = { html: '', baseUrl: 'https://example.com/', scriptProbe: true, syncHttp: () => ({ ok: true, status: 200, body: '{}' }) };
const KEY = '0123456789abcdef';
const IV = 'fedcba9876543210';
const PLAIN = '第一章 测试正文内容';

function aesCipher(plain, pad = 'pkcs7', key = KEY, iv = IV) {
  let input = Buffer.from(plain, 'utf-8');
  if (pad === 'zero') {
    const rem = input.length % 16;
    if (rem) input = Buffer.concat([input, Buffer.alloc(16 - rem)]);
  }
  const c = crypto.createCipheriv('aes-128-cbc', Buffer.from(key), Buffer.from(iv));
  c.setAutoPadding(pad !== 'nopadding' && pad !== 'zero');
  return Buffer.concat([c.update(input), c.final()]).toString('base64');
}

test('java.strToBytes 返回 Java byte[] 语义的字节数组', () => {
  const r = runJsCore('const b = java.strToBytes("中文"); result = b.length + ":" + b[0] + ":" + b[1] + ":" + b[2];', ctx);
  assert.equal(r.ok, true, r.events.map((e) => e.reason).join(';'));
  assert.equal(r.value, '6:228:184:173');
});

test('java.createSymmetricCrypto(...).decryptStr 对齐语料调用形态', () => {
  const cipher = aesCipher(PLAIN);
  const code = `
    const keyBytes = java.strToBytes(${JSON.stringify(KEY)});
    const ivBytes = java.strToBytes(${JSON.stringify(IV)});
    const Cipher = java.createSymmetricCrypto("AES/CBC/Pkcs7Padding", keyBytes, ivBytes);
    result = Cipher.decryptStr(java.base64DecodeToByteArray(${JSON.stringify(cipher)}));
  `;
  const r = runJsCore(code, ctx);
  assert.equal(r.ok, true, r.events.map((e) => e.reason).join(';'));
  assert.equal(r.value, PLAIN);
});

test('java.aesBase64DecodeToString 对齐 AES/CBC/PKCS5Padding 与 ZeroPadding', () => {
  for (const [pad, transformation, plain] of [
    ['pkcs7', 'AES/CBC/PKCS5Padding', PLAIN],
    ['zero', 'aes/cbc/ZeroPadding', 'hello zero padding'],
  ]) {
    const cipher = aesCipher(plain, pad);
    const code = `result = java.aesBase64DecodeToString(${JSON.stringify(cipher)}, ${JSON.stringify(KEY)}, ${JSON.stringify(transformation)}, ${JSON.stringify(IV)});`;
    const r = runJsCore(code, ctx);
    assert.equal(r.ok, true, `${transformation}: ${r.events.map((e) => e.reason).join(';')}`);
    assert.equal(r.value, plain);
  }
});

test('createSymmetricCrypto 支持字符串 key/iv 与 encryptStr 往返', () => {
  const code = `
    const c = java.createSymmetricCrypto("AES/CBC/PKCS7Padding", ${JSON.stringify(KEY)}, ${JSON.stringify(IV)});
    const enc = c.encryptStr(${JSON.stringify(PLAIN)});
    result = c.decryptStr(enc);
  `;
  const r = runJsCore(code, ctx);
  assert.equal(r.ok, true, r.events.map((e) => e.reason).join(';'));
  assert.equal(r.value, PLAIN);
});

test('未识别算法 / 非法密钥长度结构化报错，不伪造结果', () => {
  const badAlg = runJsCore('result = java.createSymmetricCrypto("AES/XYZ/PKCS7Padding", java.strToBytes("0123456789abcdef"), java.strToBytes("fedcba9876543210")).decryptStr("x");', ctx);
  assert.equal(badAlg.ok, false);
  assert.equal(badAlg.errorKind, 'JAVA_API_UNSUPPORTED');
  const badKey = runJsCore('result = java.createSymmetricCrypto("AES/CBC/PKCS7Padding", java.strToBytes("short"), java.strToBytes("fedcba9876543210")).decryptStr("x");', ctx);
  assert.equal(badKey.ok, false);
  assert.equal(badKey.errorKind, 'JAVA_API_UNSUPPORTED');
});

test('java.refreshExplore 为客户端 UI 指令，保持结构化不支持而非伪成功', () => {
  const r = runJsCore('result = java.refreshExplore();', ctx);
  assert.equal(r.ok, false);
  assert.equal(r.errorKind, 'JAVA_API_UNSUPPORTED');
});

test('timeFormatUTC 与 t2s 既有语义不回退', () => {
  const r = runJsCore('result = java.timeFormat(1700000000000, "yyyy/MM/dd HH:mm", 8) + "|" + java.t2s("繁體中文");', ctx);
  assert.equal(r.ok, true, r.events.map((e) => e.reason).join(';'));
  assert.match(r.value, /\|繁体中文$/);
  assert.match(r.value, /^2023\/11\/15/);
});
