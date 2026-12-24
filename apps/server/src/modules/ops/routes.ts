import type { Context } from 'hono'
import type { AppEnv } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from '../apikeys/middleware'
import { sweepOrphanBlobs } from './orphans'
import { runOrphanSweepRequestSchema } from './schemas'
import { opsState } from './state'
import { checkStuckEnvelopes } from './stuck'
import type { AdminHealth, OrphanSweepReport } from './types'

// Instance-admin operations API (task #194), mounted at /api/admin. Browser session of an instance administrator
// only (API keys get 403): these answers describe every workspace on the instance.
//   GET  /api/admin/health              detailed health: stuck completions (fresh check, no retry), last orphan sweep
//   POST /api/admin/orphan-sweep {dryRun?}   run the orphan blob sweep now

function requireInstanceAdmin(c: Context<AppEnv>) {
  const auth = requireSessionAuth(c)
  if (!auth.isInstanceAdmin) throw new AppError('forbidden', 'Only instance administrators can see instance operations.')
  return auth
}

export function opsRoutes() {
  const r = createRouter()

  r.get('/health', async (c) => {
    requireInstanceAdmin(c)
    const deps = c.get('deps')
    const { config } = deps
    const body: AdminHealth = {
      ok: true,
      version: config.version,
      mode: config.mode,
      stuckEnvelopes: await checkStuckEnvelopes(deps, { retry: false, log: false }),
      orphanSweep: {
        intervalHours: config.orphanSweepIntervalHours,
        graceHours: config.orphanSweepGraceHours,
        dryRun: config.orphanSweepDryRun,
        lastRun: opsState(deps).lastSweep,
      },
    }
    return c.json(body)
  })

  r.post('/orphan-sweep', async (c) => {
    requireInstanceAdmin(c)
    const { dryRun } = await parseJson(c, runOrphanSweepRequestSchema)
    return c.json<OrphanSweepReport>(await sweepOrphanBlobs(c.get('deps'), { dryRun }))
  })

  return r
}
