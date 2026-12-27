'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { detectDuplicates } = require('../dedupe');

const base = (id, name, url, opts = {}) => ({
  id, name, url, type: 0, type_label: '小说', group_name: '综合书源', successful: false,
  identity_key: url.toLowerCase() + '|0',
  source: { bookSourceName: name, bookSourceUrl: url, searchUrl: 'https://example.com/s?q={{key}}',
    ruleSearch: { bookList: '@css:tbody tr', name: 'tag.a@text', bookUrl: 'tag.a@href' }, ...(opts.source || {}) },
  ...opts,
});

test('检测精确同根、规则一致、URL/名称相似，并保留 #/## 同根键碰撞', () => {
  const items = [
    base(1, '碰撞甲', 'https://c.example.com/x'),
    base(2, '碰撞乙', 'https://c.example.com/x#alt'), // 同根键碰撞（设计保留）
    base(3, '示例书源', 'https://a.example.com/book/1'),
    base(4, '示例书源 1', 'https://a.example.com/book/11'), // URL 高相似
    base(5, '另一站点', 'https://b.example.org/other'),
    base(6, '另一站点副本', 'https://b.example.org/other'), // 同根+同规则
  ];
  const res = detectDuplicates(items, { threshold: 0.86 });
  assert.ok(res.summary.total_groups >= 3);
  const collision = res.groups.find((g) => g.preserved_collision);
  assert.ok(collision, '应识别 #/## 同根键碰撞');
  assert.deepEqual(collision.recommended_delete_ids, [], '设计保留的碰撞不自动建议删除');
  const dup = res.groups.find((g) => g.items.some((x) => x.id === 5) && g.items.some((x) => x.id === 6));
  assert.ok(dup);
  assert.ok(dup.reasons.includes('exact_root'));
  assert.equal(dup.keep_id, 5);
  assert.deepEqual(dup.recommended_delete_ids, [6]);
  const similar = res.groups.find((g) => g.items.some((x) => x.id === 3) && g.items.some((x) => x.id === 4));
  assert.ok(similar && similar.reasons.includes('similar_url'));
});

test('保留已校验成功的源作为推荐保留项', () => {
  const items = [
    base(10, '同名源', 'https://x.example.com', { successful: false }),
    base(11, '同名源', 'https://x.example.com', { successful: true, last_validated_at: '2026-12-27T09:00:00Z' }),
  ];
  const res = detectDuplicates(items);
  assert.equal(res.groups[0].keep_id, 11);
  assert.deepEqual(res.groups[0].recommended_delete_ids, [10]);
});

test('findSimilar：按同根 / 同规则 / 同域 / 名称相似找出库中相似书源', () => {
  const { findSimilar } = require('../dedupe');
  const items = [
    base(1, '晋江文学城手机版', 'https://m.jjwxc.net/free'),
    base(2, '晋江文学城（备用）', 'https://m.jjwxc.net/free#alt'),
    base(3, '起点中文网（手机版）', 'https://m.qidian.com/'),
    base(4, '无关站点', 'https://other.example.org/x'),
  ];
  const input = { name: '晋江文学城手机版', url: 'https://m.jjwxc.net/free', type: 0 };
  const hits = findSimilar(input, items, { threshold: 0.6 });
  assert.ok(hits.length >= 2);
  assert.equal(hits[0].item.id, 1);
  assert.ok(hits[0].reasons.includes('exact_root'));
  const ids = hits.map((h) => h.item.id);
  assert.ok(ids.includes(2));
  assert.ok(!ids.includes(4));
  // 仅同域名也能命中（同站点不同路径）
  const hostHits = findSimilar({ name: 'x', url: 'https://m.jjwxc.net/other', type: 0 }, items, { threshold: 0.6 });
  assert.ok(hostHits.some((h) => h.item.id === 1 && (h.reasons.includes('same_host') || h.reasons.includes('similar_url'))));
});
