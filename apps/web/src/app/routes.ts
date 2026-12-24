// Every planned route (docs/ARCHITECTURE.md §12), one line each. Owner: frontend-shell.
// Feature agents edit ONLY their own feature folder; the page module named here is theirs.
// Paths are referenced through ROUTES so links never drift from the router.
export const ROUTES = {
  home: '/',                              // quick-sign (+ marketing sections)
  pricing: '/pricing',                    // marketing
  verify: '/verify',                      // verify
  terms: '/terms',                        // marketing/legal (docs/legal/TERMS.md)
  privacy: '/privacy',                    // marketing/legal (docs/legal/PRIVACY.md)
  esignDisclosure: '/esign-disclosure',   // marketing/legal (docs/legal/ESIGN_DISCLOSURE.md)
  login: '/login',                        // auth
  signup: '/signup',                      // auth
  reset: '/reset',                        // auth
  verifyEmail: '/verify-email',           // auth
  invite: '/invite',                      // auth (team invitation accept, ee API)
  setup: '/setup',                        // auth (self-host first administrator)
  sign: '/sign/:token',                   // signing (token, no shell)
  phoneDraw: '/draw/:pairId',             // phone-draw: "Sign on your phone" pad (no shell, task #236)
  dashboard: '/dashboard',                // dashboard
  newEnvelope: '/envelopes/new',          // composer
  editEnvelope: '/envelopes/:id/edit',    // composer
  envelope: '/envelopes/:id',             // envelope detail
  templates: '/templates',                // templates
  editTemplate: '/templates/:id/edit',    // templates
  useTemplate: '/templates/:id/use',      // templates
  settings: '/settings',                  // settings
  settingsSection: '/settings/:section',  // settings
} as const

export const envelopePath = (id: string) => `/envelopes/${encodeURIComponent(id)}`
export const editEnvelopePath = (id: string) => `/envelopes/${encodeURIComponent(id)}/edit`
export const editTemplatePath = (id: string) => `/templates/${encodeURIComponent(id)}/edit`
export const templateUsePath = (id: string) => `/templates/${encodeURIComponent(id)}/use`
export const signPath = (token: string) => `/sign/${encodeURIComponent(token)}`
export const settingsPath = (section?: string) => (section ? `/settings/${encodeURIComponent(section)}` : '/settings')

/**
 * Route `handle` read by AppShell (#107). `chrome: 'focus'` renders the route full-bleed inside the signed-in
 * shell with no topbar or AppNav (the page brings its own bar, e.g. the composer, DESIGN.md §5.6).
 */
export interface ShellRouteHandle {
  chrome?: 'app' | 'focus'
}
export const FOCUS_CHROME: ShellRouteHandle = { chrome: 'focus' }
