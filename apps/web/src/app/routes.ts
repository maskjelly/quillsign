// Every planned route (docs/ARCHITECTURE.md §12), one line each. Owner: frontend-shell.
// Feature agents edit ONLY their own feature folder; the page module named here is theirs.
// Paths are referenced through ROUTES so links never drift from the router.
export const ROUTES = {
  home: '/',                              // quick-sign (+ marketing sections)
  pricing: '/pricing',                    // marketing
  verify: '/verify',                      // verify
  login: '/login',                        // auth
  signup: '/signup',                      // auth
  reset: '/reset',                        // auth
  verifyEmail: '/verify-email',           // auth
  sign: '/sign/:token',                   // signing (token, no shell)
  dashboard: '/dashboard',                // dashboard
  newEnvelope: '/envelopes/new',          // composer
  editEnvelope: '/envelopes/:id/edit',    // composer
  envelope: '/envelopes/:id',             // envelope detail
  settings: '/settings',                  // settings
  settingsSection: '/settings/:section',  // settings
} as const

export const envelopePath = (id: string) => `/envelopes/${encodeURIComponent(id)}`
export const editEnvelopePath = (id: string) => `/envelopes/${encodeURIComponent(id)}/edit`
export const signPath = (token: string) => `/sign/${encodeURIComponent(token)}`
export const settingsPath = (section?: string) => (section ? `/settings/${encodeURIComponent(section)}` : '/settings')
