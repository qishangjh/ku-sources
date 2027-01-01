'use strict';
/**
 * 离线简易 JSONPath 求值：支持无 $ 前缀、$.a.b、$.a[*]、$[0,1]、$..key、属性名引用等常见书源写法。
 * 被 check.js（JSON 响应/目录解析）与 jsSandbox.js（java.getString("$.field")）共用。
 */
function looksLikeJsonPathRule(expr) {
  const s = String(expr || '').trim().replace(/^@json:/i, '');
  return s.startsWith('$') || /^[A-Za-z_][\w-]*(\.|\[|$)/.test(s);
}

function evalSimpleJsonPath(doc, expr) {
  let path = String(expr || '').trim().replace(/^@json:/i, '');
  // Legado 语义：JSONPath 规则允许用 `||` 按顺序尝试备选路径（如 `$.data.result||$.data.data`）。
  if (path.includes('||')) {
    const parts = path.split('||').map((s) => s.trim()).filter(Boolean);
    let last = { ok: false, value: undefined };
    for (const part of parts) {
      const r = evalSimpleJsonPath(doc, part);
      last = r;
      if (r.ok && r.value !== undefined && r.value !== null && !(Array.isArray(r.value) && r.value.length === 0)) return r;
    }
    return last;
  }
  if (!path.startsWith('$')) {
    if (!/^[A-Za-z_][\w-]*(\.|\[|$)/.test(path)) return { ok: false, value: undefined };
    path = `$.${path}`;
  }
  path = path.replace(/\$\.\[/g, '$['); // 兼容 `$.[*]` 这类 Legado 写法
  const tokens = [];
  const re = /\.\.([A-Za-z_][\w-]*|\*)|\.([A-Za-z_][\w-]*|\*)|\[([^\]]+)\]/g;
  let m, last = 0;
  while ((m = re.exec(path))) {
    const gap = path.slice(last, m.index);
    if (gap !== '' && gap !== '$') return { ok: false, value: undefined };
    if (m[1]) tokens.push({ type: 'recursive', key: m[1] });
    else if (m[2]) tokens.push({ type: 'key', key: m[2] });
    else {
      const inner = m[3].trim();
      if (/^\d+$/.test(inner)) tokens.push({ type: 'indices', indices: [Number(inner)] });
      else if (/^(\d+\s*,\s*)+\d+$/.test(inner)) tokens.push({ type: 'indices', indices: inner.split(',').map(Number) });
      else if (inner === '*') tokens.push({ type: 'wildcard' });
      else tokens.push({ type: 'keys', keys: inner.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')) });
    }
    last = re.lastIndex;
  }
  if (last !== path.length) return { ok: false, value: undefined };
  let cur = [doc];
  for (const t of tokens) {
    const next = [];
    for (const node of cur) {
      if (node === null || node === undefined) continue;
      if (t.type === 'indices') {
        if (Array.isArray(node)) for (const i of t.indices) if (node[i] !== undefined) next.push(node[i]);
      } else if (t.type === 'wildcard') {
        next.push(...(Array.isArray(node) ? node : Object.values(node)));
      } else if (t.type === 'key' || t.type === 'keys') {
        const keys = t.type === 'key' ? [t.key] : t.keys;
        if (Array.isArray(node)) {
          for (const item of node) if (item && typeof item === 'object') {
            for (const k of keys) if (item[k] !== undefined) next.push(item[k]);
          }
        } else if (typeof node === 'object') {
          for (const k of keys) if (node[k] !== undefined) next.push(node[k]);
        }
      } else if (t.type === 'recursive') {
        const walk = (n) => {
          if (!n || typeof n !== 'object') return;
          for (const [k, v] of Object.entries(n)) {
            if (t.key === '*' || k === t.key) next.push(v);
            walk(v);
          }
        };
        walk(node);
      }
    }
    cur = next;
  }
  const value = cur.length === 0 ? undefined : (cur.length === 1 ? cur[0] : cur);
  return { ok: value !== undefined, value };
}

module.exports = { looksLikeJsonPathRule, evalSimpleJsonPath };
