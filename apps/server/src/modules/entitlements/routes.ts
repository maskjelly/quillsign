import { PLANS, type Entitlements, type PlansResponse } from '@quillsign/core'
import { requireAuth } from '../auth/middleware'
import { createRouter } from '../../platform/router'
import { entitlementsForRequest } from './middleware'
import { toEntitlementsView } from './service'

// Mounted at /api (docs/ARCHITECTURE.md §10.7). Owner: entitlements (task #9).
export function entitlementsRoutes() {
  const r = createRouter()
  r.get('/plans', (c) => c.json<PlansResponse>({ items: Object.values(PLANS) }))
  r.get('/entitlements', async (c) => {
    requireAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<Entitlements>(await toEntitlementsView(await entitlementsForRequest(c)))
  })
  return r
}
