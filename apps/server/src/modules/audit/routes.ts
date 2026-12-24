import { createRouter } from '../../platform/router'

// Mounted at /api (docs/ARCHITECTURE.md §10.6). Owner: audit (task #37) + verify (task #8).
// GET /envelopes/:id/audit (user), POST /verify (public, 30/min per IP).
export function auditRoutes() {
  const r = createRouter()
  return r
}
