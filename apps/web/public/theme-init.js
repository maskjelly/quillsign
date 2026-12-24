// Resolves the colour theme before first paint (decision design:theme, task #27).
// Loaded as a blocking external script (not inline) so it works under the CSP in ARCHITECTURE §14.
// Setting: localStorage 'quillsign.theme' = light | dark | system (default system).
// Marketing pages (/ and /pricing) are light-only in v1. The SPA re-applies on navigation (src/app/theme.ts).
;(function () {
  try {
    var path = location.pathname
    var marketing = path === '/' || path === '/pricing'
    var pref = localStorage.getItem('quillsign.theme') || 'system'
    var dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.setAttribute('data-theme', !marketing && dark ? 'dark' : 'light')
  } catch {
    document.documentElement.setAttribute('data-theme', 'light')
  }
})()
