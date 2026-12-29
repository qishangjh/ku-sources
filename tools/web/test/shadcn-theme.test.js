'use strict';
/** UI 上游对齐回归：以 github.com/shadcn-ui/ui (New York v4 · Blue) 为设计令牌与组件规范 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'booksource-theme-'));
process.env.EVIDENCE_STORE = path.join(tmp, 'evidence.json');
const { createServer } = require('../server');

const tokens = fs.readFileSync(path.join(PUBLIC, 'tokens.css'), 'utf8');
const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const themeJs = fs.readFileSync(path.join(PUBLIC, 'js', 'theme.js'), 'utf8');

test('令牌层对齐 shadcn/ui New York v4 + Blue 主题，含 light/dark 双模式', () => {
  for (const token of [
    '--radius: 0.625rem', '--background', '--foreground', '--card', '--popover',
    '--primary', '--primary-foreground', '--secondary', '--muted', '--muted-foreground',
    '--accent', '--destructive', '--border', '--input', '--ring',
    '--chart-1', '--chart-5', '--sidebar', '--sidebar-primary', '--selection',
  ]) {
    assert.ok(tokens.includes(token), `缺少上游令牌 ${token}`);
  }
  assert.ok(tokens.includes('.dark {'), '应提供 shadcn 深色模式令牌');
  assert.ok(tokens.includes('oklch(0.488 0.243 264.376)'), '应使用上游 Blue 主题 primary');
  assert.ok(tokens.includes('oklch(0.424 0.199 265.638)'), '应使用上游 Blue 主题 dark primary');
  assert.equal((tokens.match(/:root \{/g) || []).length, 1, '令牌只在 tokens.css 定义一次');
  assert.ok(!css.trimStart().startsWith(':root'), 'style.css 不应重复定义旧 :root 令牌');
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(css.replace(/#dedupe-modal/g, '')), '样式表不应残留硬编码颜色');
});

test('组件样式对齐 shadcn 按钮 / 卡片 / 徽章 / 输入 / 表格 / 弹窗 / 进度条', () => {
  assert.match(css, /Button · buttonVariants/);
  assert.match(css, /\.btn\.primary[\s\S]{0,240}--primary-foreground/);
  assert.match(css, /\.btn\.danger[\s\S]{0,240}--destructive/);
  assert.match(css, /focus-visible:border-ring|color-mix\(in oklab, var\(--ring\) 50%/);
  assert.match(css, /\.card \{[\s\S]{0,200}--card-foreground/);
  assert.match(css, /\.tag \{[\s\S]{0,160}9999px/);
  assert.match(css, /\.tab::after/);
  assert.match(css, /table\.lib thead th \{[\s\S]{0,200}--muted/);
  assert.match(css, /\.popover, \.modal, \.drawer \{[\s\S]{0,200}--popover/);
  assert.match(css, /\.progress-track/);
});

test('页面接入令牌层、data-slot 与主题切换入口', () => {
  assert.ok(html.indexOf('/tokens.css') < html.indexOf('/style.css'), 'tokens.css 必须在 style.css 之前加载');
  assert.match(html, /classList\.toggle\('dark', dark\)/, '首屏防闪烁脚本应前置 .dark');
  assert.match(html, /id="theme-toggle"/);
  assert.match(html, /data-slot="sidebar"/);
  assert.match(html, /data-slot="table"/);
  assert.match(html, /data-slot="dialog-content"/);
  assert.match(themeJs, /'light', 'dark', 'system'/);
  assert.match(themeJs, /dataset\.slot/, '初始化时应按 shadcn 约定补全 data-slot');
  assert.match(themeJs, /localStorage\.getItem\(STORAGE_KEY\)/);
  assert.match(themeJs, /const STORAGE_KEY = 'ku-theme'/);
});

test('新增静态资源可通过服务端白名单访问', async (t) => {
  const web = createServer();
  const port = await new Promise((resolve) => web.listen(0, '127.0.0.1', () => resolve(web.address().port)));
  t.after(async () => { await new Promise((resolve) => web.close(resolve)); fs.rmSync(tmp, { recursive: true, force: true }); });
  for (const [name, mime] of [['/tokens.css', /text\/css/], ['/js/theme.js', /javascript/]]) {
    const resp = await fetch(`http://127.0.0.1:${port}${name}`);
    assert.equal(resp.status, 200, `${name} 应可访问`);
    assert.match(resp.headers.get('content-type') || '', mime);
    assert.ok((await resp.text()).length > 100);
  }
});
