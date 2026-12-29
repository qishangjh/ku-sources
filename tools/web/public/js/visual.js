/** 三模式编辑 · 可视化规则链路图与规则类型徽标（与表单/JSON 共享编辑态） */
import { $, api, esc, toast } from './utils.js';

const STAGES = [
  { key: 'search', label: '搜索', url: 'searchUrl', groups: ['ruleSearch'] },
  { key: 'discovery', label: '发现', url: 'exploreUrl', groups: ['ruleExplore'] },
  { key: 'info', label: '详情', url: 'bookUrlPattern', groups: ['ruleBookInfo'] },
  { key: 'toc', label: '目录', url: '', groups: ['ruleToc'] },
  { key: 'content', label: '正文', url: '', groups: ['ruleContent'] },
];

export function ruleKind(v) {
  const s = String(v || '');
  if (/^@css:|@css:/i.test(s)) return { text: 'CSS', cls: 'vk-css' };
  if (/^@json:|jsonPath|^\$/i.test(s)) return { text: 'JSONPath', cls: 'vk-json' };
  if (/^@xpath:|^\/\//i.test(s)) return { text: 'XPath', cls: 'vk-xpath' };
  if (/@js:|<js>/i.test(s)) return { text: 'JS', cls: 'vk-js' };
  if (/@webjs:/i.test(s)) return { text: '@webjs', cls: 'vk-warn' };
  if (/@Header:/i.test(s)) return { text: '@Header', cls: 'vk-warn' };
  if (/##.*##/.test(s)) return { text: '正则', cls: 'vk-regex' };
  return s ? { text: '默认', cls: 'vk-default' } : null;
}
function fieldBadges(obj) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([k, v]) => ({
    key: k, val: String(v), kind: ruleKind(v),
  }));
}

export function renderVisualRules(source) {
  const s = source || {};
  const cards = STAGES.map((st) => {
    const fields = st.groups.flatMap((g) => fieldBadges(s[g]));
    return { ...st, fields, url: st.url ? String(s[st.url] || '') : '', count: fields.length };
  });
  const w = 120, gap = 24, x0 = 12, y0 = 26;
  const nodes = cards.map((c, i) => {
    const x = x0 + i * (w + gap);
    const active = c.count > 0 || c.url;
    return `<g>
      <rect x="${x}" y="${y0}" width="${w}" height="46" rx="9" fill="${active ? 'var(--primary-soft)' : 'var(--surface-2)'}" stroke="${active ? 'var(--primary)' : 'var(--line)'}" stroke-width="1.4"/>
      <text x="${x + w / 2}" y="${y0 + 20}" text-anchor="middle" font-size="13" font-weight="700" fill="var(--foreground)">${c.label}</text>
      <text x="${x + w / 2}" y="${y0 + 37}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${c.count} 条规则${c.url ? ' · 有入口' : ''}</text>
      ${i < cards.length - 1 ? `<path d="M${x + w + 3} ${y0 + 23} H${x + w + gap - 5}" stroke="var(--muted)" stroke-width="1.5" marker-end="url(#vk-arrow)"/>` : ''}
    </g>`;
  }).join('');
  const svg = `<svg viewBox="0 0 ${x0 * 2 + 5 * w + 4 * gap} 84" style="width:100%;max-width:820px;height:auto" role="img" aria-label="搜索到正文的规则链路图">
    <defs><marker id="vk-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="var(--muted)"/></marker></defs>
    ${nodes}
  </svg>`;
  const detail = cards.map((c) => `<div class="vk-card">
    <div class="vk-head"><strong>${c.label}</strong><span class="hint">${c.count} 条规则</span>${c.url ? `<code class="vk-url" title="${esc(c.url)}">${esc(c.url.slice(0, 90))}</code>` : ''}</div>
    ${c.fields.length ? `<div class="vk-fields">${c.fields.map((f) => `<div class="vk-row"><code>${esc(f.key)}</code>${f.kind ? `<span class="vk-badge ${f.kind.cls}">${f.kind.text}</span>` : ''}<span class="vk-val" title="${esc(f.val)}">${esc(f.val.slice(0, 120))}</span></div>`).join('')}</div>` : '<div class="hint">未配置该阶段规则</div>'}
  </div>`).join('');
  return `<div class="vk-wrap">${svg}<div class="vk-grid">${detail}</div></div>`;
}

let converted = null;
export function initVisual(getSource, setSource) {
  const body = $('s2-visual-body');
  const apply = $('s2-convert-apply');
  const render = () => {
    if (!body) return;
    const s = getSource();
    body.innerHTML = renderVisualRules(s);
    converted = null;
    apply?.classList.add('hidden');
  };
  $('s2-convert')?.addEventListener('click', async () => {
    const s = getSource();
    try {
      const d = await api('/api/convert', { source: s });
      if (!d.success) return toast(d.error || '当前书源不支持转换', 'err');
      converted = d.result;
      apply?.classList.remove('hidden');
      body.innerHTML = renderVisualRules(d.result)
        + `<div class="callout warn" style="margin-top:12px"><span>已预览 ${esc(d.from_format)} → ${esc(d.to_format)} 转换结果（仅字段映射，不自动写库）。确认无误后点「应用转换结果」回填编辑器。</span></div>`;
      toast('✓ 已生成转换预览', 'ok');
    } catch (e) { toast('转换失败：' + e.message, 'err'); }
  });
  apply?.addEventListener('click', () => {
    if (!converted) return;
    setSource(converted);
    render();
    toast('✓ 已应用转换结果到编辑器（尚未写库）', 'ok');
  });
  return { render };
}
