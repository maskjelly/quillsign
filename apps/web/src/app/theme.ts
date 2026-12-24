// Theme resolution shared with public/theme-init.js (decision design:theme).
export type ThemePreference = 'light' | 'dark' | 'system'
export const THEME_STORAGE_KEY = 'quillsign.theme'

const MARKETING_PATHS = new Set(['/', '/pricing'])

export function getThemePreference(): ThemePreference {
  const v = localStorage.getItem(THEME_STORAGE_KEY)
  return v === 'light' || v === 'dark' ? v : 'system'
}

export function setThemePreference(pref: ThemePreference) {
  localStorage.setItem(THEME_STORAGE_KEY, pref)
  applyTheme(location.pathname)
}

/** Writes data-theme on <html>. Marketing pages are light-only in v1. */
export function applyTheme(pathname: string) {
  const pref = getThemePreference()
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = !MARKETING_PATHS.has(pathname) && dark ? 'dark' : 'light'
}
