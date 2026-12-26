import { themeSchema, type Theme } from '@shared/contracts';

const KEY = 'macharkach.theme';
const darkQuery = '(prefers-color-scheme: dark)';

/** Sets the colours of the whole page (tokens.css). "system" follows the device. */
export function applyTheme(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia(darkQuery).matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#25232B' : '#FAF7EF');
}

/** The last choice is remembered in this browser, so the page does not flash in the wrong colours while loading. */
export function applyRememberedTheme(): void {
  applyTheme(themeSchema.catch('light').parse(localStorage.getItem(KEY)));
}

export function rememberTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme);
}

export function onDeviceThemeChange(callback: () => void): () => void {
  const query = window.matchMedia(darkQuery);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}
