/** shadcn/ui 主题模式切换：light / dark / system（与上游 .dark 令牌一致） */
import { toast } from './utils.js';

const STORAGE_KEY = 'ku-theme';
const ORDER = ['light', 'dark', 'system'];
const LABELS = { light: '浅色主题', dark: '深色主题', system: '跟随系统' };
const ICONS = {
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  system: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>',
};

export function resolveTheme(mode) {
  if (mode === 'dark' || mode === 'light') return mode;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(mode) {
  const resolved = resolveTheme(mode);
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = mode;
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.innerHTML = ICONS[mode] || ICONS.system;
    btn.title = `${LABELS[mode]}（点击切换）`;
    btn.setAttribute('aria-label', btn.title);
  }
}

export function getThemeMode() {
  try {
    const mode = localStorage.getItem(STORAGE_KEY);
    return ORDER.includes(mode) ? mode : 'system';
  } catch {
    return 'system';
  }
}

export function setThemeMode(mode) {
  try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* 隐私模式忽略 */ }
  applyTheme(mode);
}

export function initTheme() {
  // 对齐上游 data-slot 约定，保持既有 class / id 不变
  const slots = [
    ['.btn', 'button'], ['.card', 'card'], ['.tag', 'badge'],
    ['.card-pad', 'card-content'], ['.tab', 'tabs-trigger'],
    ['.drawer-tabs', 'tabs-list'], ['.modal', 'dialog-content'],
    ['.mask', 'dialog-overlay'], ['.popover', 'popover'],
    ['.progress-track', 'progress'], ['.progress-fill', 'progress-indicator'],
    ['.nav', 'sidebar-menu'], ['.topbar', 'header'],
  ];
  for (const [sel, slot] of slots) {
    document.querySelectorAll(sel).forEach((el) => { if (!el.dataset.slot) el.dataset.slot = slot; });
  }
  applyTheme(getThemeMode());
  const btn = document.getElementById('theme-toggle');
  btn?.addEventListener('click', () => {
    const next = ORDER[(ORDER.indexOf(getThemeMode()) + 1) % ORDER.length];
    setThemeMode(next);
    toast(`已切换为${LABELS[next]}`, 'ok');
  });
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (getThemeMode() === 'system') applyTheme('system');
  });
}
