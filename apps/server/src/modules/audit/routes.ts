import type { AuditTrail, VerifyResult } from '@quillsign/core'
import { rateLimit } from '../../platform/ratelimit'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { loadEnvelopeFor } from '../auth/middleware'
import { verifyRequestSchema } from '@quillsign/core/api/schemas'
import { auditTrail } from './service'
import { verifyHash } from './verify'

// Mounted at /api (docs/ARCHITECTURE.md §10.6). Owner: backend-envelopes (tasks #37 audit, #8 verify).
export function auditRoutes() {
  const r = createRouter()

  // GET /api/envelopes/:id/audit (user): full trail + chain verification. Foreign ids -> 404.
  r.get('/envelopes/:id/audit', async (c) => {
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'read')
    return c.json<AuditTrail>(await auditTrail(c.get('deps').db, env.id))
  })

  // POST /api/verify (public, 30/min per IP): hash-only lookup; drafts never match.
  r.post('/verify', rateLimit({ name: 'verify', limit: 30, windowMs: 60_000 }), async (c) => {
    const { sha256 } = await parseJson(c, verifyRequestSchema)
    return c.json<VerifyResult>(await verifyHash(c.get('deps').db, sha256))
  })

  return r
}
