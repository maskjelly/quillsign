import { createRouter } from '../../platform/router'

// /api/envelopes (docs/ARCHITECTURE.md §10.4). Owner: backend-envelopes (task #5).
// Note: GET /api/envelopes/:id/audit belongs to the audit module (mounted separately).
export function envelopesRoutes() {
  const r = createRouter()
  return r
}
