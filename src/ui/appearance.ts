// Applies the colour scheme and board theme to the document.
import { data } from '../store.ts';

const dark = (): MediaQueryList => matchMedia('(prefers-color-scheme: dark)');

export function resolvedTheme(): 'dark' | 'light' {
  const t = data.settings.theme;
  if (t === 'dark' || t === 'light') return t;
  return dark().matches ? 'dark' : 'light';
}

export function applyAppearance(): void {
  const root = document.documentElement;
  const theme = resolvedTheme();
  root.dataset.theme = theme;
  root.dataset.board = data.settings.boardTheme;
  root.style.colorScheme = theme;
  const color = getComputedStyle(root).getPropertyValue('--theme-color').trim() || (theme === 'dark' ? '#0a0c11' : '#f4efe3');
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = color;
  try {
    // Read by the inline script in index.html so the first paint already has the right colours.
    localStorage.setItem('blindr.theme', data.settings.theme);
  } catch {
    /* ignore */
  }
}

export function watchSystemTheme(): void {
  try {
    dark().addEventListener('change', () => {
      if (data.settings.theme === 'auto') applyAppearance();
    });
  } catch {
    /* older Safari */
  }
}
