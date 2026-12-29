'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../store');
const { lookupCandidateSources } = require('../candidateLookup');

function sample(url, name, extra = {}) {
  return {
    bookSourceName: name, bookSourceUrl: url, bookSourceType: 0,
    searchUrl: `${url}/search?q={{key}}`,
    ruleSearch: { bookList: '@css:ul li', name: 'tag.a@text', bookUrl: 'tag.a@href', ...(extra.ruleSearch || {}) },
    ruleBookInfo: { name: 'h1@text' },
    ruleToc: { chapterList: '@css:a[href]' },
    ruleContent: { content: 'id.content@text' },
  };
}

test('A 精确复用只认同 host；成功/ENABLE、最近校验、规则完整度依次排序', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-cand-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const wap = store.upsert({ source: sample('https://wap.faloo.com/', '飞卢wap'), origin: 'upload' });
    const weak = store.upsert({ source: { ...sample('https://www.faloo.com/', '飞卢普通'), bookSourceType: 1 }, origin: 'upload' });
    const good = store.upsert({ source: sample('https://www.faloo.com/', '飞卢主站', { ruleSearch: { author: 'tag.a@text' } }), origin: 'upload' });
    store.recordValidation(good.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    store.recordValidation(wap.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });

    const out = lookupCandidateSources(store, 'https://www.faloo.com/', { title: '飞卢小说网' });
    assert.equal(out.scanned, 3);
    assert.equal(out.exact.length, 2);
    assert.equal(out.exact[0].id, good.id);
    assert.equal(out.exact[0].protected, true);
    assert.ok(out.exact[0].rule_completeness > out.exact[1].rule_completeness);
    assert.ok(out.exact.every((x) => x.url === 'https://www.faloo.com/'));
    // B 不含 A 已命中的同 host 源；同根域 wap 作为相似候选
    assert.equal(out.similar.some((x) => x.id === weak.id), false);
    assert.ok(out.similar.some((x) => x.id === wap.id));
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('B 相似框架仅取成功源，并替换 bookSourceUrl 生成骨架草稿', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-cand-'));
  const store = new LibraryStore(path.join(tmp, 'library.sqlite'));
  try {
    const failed = store.upsert({ source: sample('https://tongren.faloo.com/', '飞卢同人'), origin: 'upload' });
    const ok = store.upsert({ source: sample('https://wap.faloo.com/', '飞卢手机'), origin: 'upload' });
    store.recordValidation(ok.id, { verdict: 'valid', disposition: 'ENABLE', all_four_pass: true });
    store.recordValidation(failed.id, { verdict: 'invalid', disposition: 'QUARANTINE', all_four_pass: false });

    const out = lookupCandidateSources(store, 'https://www.faloo.com/book/1', { title: '飞卢小说网', threshold: 0.7 });
    assert.equal(out.exact.length, 0);
    assert.equal(out.similar.length, 1);
    assert.equal(out.similar[0].id, ok.id);
    assert.equal(out.similar[0].source.bookSourceUrl, 'https://www.faloo.com/book/1');
    assert.deepEqual(out.similar[0].replaced_fields, ['bookSourceUrl']);
    assert.ok(out.similar[0].reasons.some((r) => ['same_root_domain', 'exact_root', 'same_rules', 'similar_name'].includes(r)));
  } finally { store.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
