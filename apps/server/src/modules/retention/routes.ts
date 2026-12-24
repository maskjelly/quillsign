import type { EnvelopeRetention, RetentionRunReport, WorkspaceRetention } from '@quillsign/core'
import { runRetentionRequestSchema } from '@quillsign/core/api/schemas'
import { AppError } from '../../platform/errors'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from '../apikeys/middleware'
import { loadEnvelopeFor, requireAuth } from '../auth/middleware'
import { runRetention } from './job'
import { envelopeRetention, workspaceRetention } from './service'

// Retention API (task #100), mounted at /api:
//   GET  /api/retention                  the active workspace's retention settings (any member)
//   GET  /api/envelopes/:id/retention    one envelope's retention state (read access to the envelope)
//   POST /api/retention/run {dryRun?}    run the retention job now (instance admin, session only)

export function retentionRoutes() {
  const r = createRouter()

  r.get('/retention', async (c) => {
    const auth = requireAuth(c)
    return c.json<WorkspaceRetention>(await workspaceRetention(c.get('deps'), auth.workspaceId))
  })

  r.get('/envelopes/:id/retention', async (c) => {
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'read')
    return c.json<EnvelopeRetention>(await envelopeRetention(c.get('deps'), env))
  })

  r.post('/retention/run', async (c) => {
    const auth = requireSessionAuth(c)
    if (!auth.isInstanceAdmin) throw new AppError('forbidden', 'Only instance administrators can run retention.')
    const { dryRun } = await parseJson(c, runRetentionRequestSchema)
    return c.json<RetentionRunReport>(await runRetention(c.get('deps'), { dryRun: dryRun ?? false }))
  })

  return r
}
