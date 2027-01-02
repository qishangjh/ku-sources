'use strict';
/** evaluateRule/selectElements 的 getDoc 复用：声明式求值同页只解析一次 DOM，脚本/JSONPath 不触发解析。 */
const test = require('node:test');
const assert = require('node:assert');
const { evaluateRule, selectElements } = require('../src/rules');

test('evaluateRule 多次声明式求值共用 getDoc，只解析一次', () => {
  let loads = 0;
  let calls = 0;
  let doc = null;
  const getDoc = () => {
    calls += 1;
    if (!doc) {
      loads += 1;
      doc = require('../src/rules').loadDoc('<div><a href="/1">第一章</a><span class="n">标题</span></div>');
    }
    return doc;
  };
  const r1 = evaluateRule('a@href', '', 'https://x/', { getDoc });
  const r2 = evaluateRule('.n@text', '', 'https://x/', { getDoc });
  assert.equal(r1.value, '/1');
  assert.equal(r2.value, '标题');
  assert.equal(calls, 2, '每次求值应走 getDoc');
  assert.equal(loads, 1, '同一 getDoc 应被复用而非重复 loadDoc');
});

test('脚本规则与 JSONPath 规则不触发 getDoc 解析', () => {
  let loads = 0;
  const getDoc = () => { loads += 1; return require('../src/rules').loadDoc('<div></div>'); };
  const js = evaluateRule('@js:result + 1', '', 'https://x/', { getDoc });
  assert.equal(js.needsJs, true);
  const json = evaluateRule('$.a', '', 'https://x/', { getDoc, json: { a: 1 } });
  assert.equal(json.value, '1');
  assert.equal(loads, 0);
});

test('selectElements 支持 getDoc 复用且保持选择结果', () => {
  let loads = 0;
  const getDoc = () => {
    loads += 1;
    return require('../src/rules').loadDoc('<ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>');
  };
  const sel = selectElements('li', '', 'https://x/', { getDoc });
  assert.equal(sel.hits, 2);
  assert.equal(loads, 1);
});
