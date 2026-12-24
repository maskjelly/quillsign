import { createRouter } from '../../platform/router'

// /api/sign/:token/* (docs/ARCHITECTURE.md §10.5). Owner: backend-signing (task #6).
// Responses must set Cache-Control: no-store and Referrer-Policy: no-referrer (http.ts already does the latter).
export function signingRoutes() {
  const r = createRouter()
  return r
}
