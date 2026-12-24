import { PLANS, type PlansResponse } from '@quillsign/core'
import { createRouter } from '../../platform/router'

// Mounted at /api (docs/ARCHITECTURE.md §10.7). Owner: entitlements (task #9).
// GET /entitlements (user) is theirs to add; GET /plans is public and complete.
export function entitlementsRoutes() {
  const r = createRouter()
  r.get('/plans', (c) => c.json<PlansResponse>({ items: Object.values(PLANS) }))
  return r
}
