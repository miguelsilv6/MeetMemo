/** localStorage key the light/dark choice is kept under. */
export const THEME_STORAGE_KEY = 'meetmemo-theme';

export type Theme = 'light' | 'dark';

/** The saved choice, or else the system's preference. */
export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage blocked (private mode): fall back to the system's preference.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Show the app in this theme (the CSS keys off <html data-theme>) and remember it. */
export function applyTheme(theme: Theme, remember = true): void {
  document.documentElement.dataset.theme = theme;
  if (!remember) return;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Not remembered: it still applies for this visit.
  }
}
