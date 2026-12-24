import { AppError, registeredJobs, registerJob, type AppEnv, type Deps } from '@quillsign/server/plugin-api'
import type { Hono, MiddlewareHandler } from 'hono'
import { BULK_SEND_JOB, bulkSendJob } from './job'
import { bulkSendRoutes } from './routes'
import { bulkSendEvents, bulkSendRows, bulkSends } from './schema'
import { holdBulkSend, isBulkSendHeld, migrateBulkSendAccessCodes } from './service'

// Bulk send (Team plan, 'bulk_send' entitlement; task #60): one template + a CSV row per envelope.
// API: /api/ee/bulk-sends (routes.ts). Rows are sent by the background job in job.ts.

export const bulkSendSchema = { bulkSends, bulkSendRows, bulkSendEvents }

export function registerBulkSend(app: Hono<AppEnv>, deps: Deps): void {
  // Fail closed (task #231): while legacy plaintext access codes are not yet migrated, every bulk-send route answers 503.
  const gate: MiddlewareHandler<AppEnv> = async (_c, next) => {
    if (isBulkSendHeld(deps)) throw new AppError('service_unavailable', 'Bulk send is unavailable until a pending data migration completes. Check the server logs and restart it.')
    await next()
  }
  app.use('/api/ee/bulk-sends', gate)
  app.use('/api/ee/bulk-sends/*', gate)
  app.route('/api/ee/bulk-sends', bulkSendRoutes(deps))
  // The job registry is process-wide; test apps register the plugin many times.
  if (!registeredJobs().some((j) => j.name === BULK_SEND_JOB)) registerJob(bulkSendJob)
}

export { processBulkSends } from './job'
export { isBulkSendHeld, migrateBulkSendAccessCodes } from './service'

/**
 * Startup migration of legacy plaintext access codes (task #218), fail closed (task #231): one retry, then bulk
 * send is held (routes 503, the job sends nothing) instead of running beside plaintext codes. Startup itself
 * continues, like the #188 secret migrations; the hold lifts once a later run (next boot) succeeds.
 */
export async function prepareBulkSend(deps: Pick<Deps, 'db' | 'log'>, migrate: typeof migrateBulkSendAccessCodes = migrateBulkSendAccessCodes): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const n = await migrate(deps)
      if (n) deps.log.info('bulk send access codes hashed', { rows: n })
      holdBulkSend(deps, false)
      return true
    } catch (err) {
      deps.log.error('bulk send access code migration failed', { err: String(err), attempt })
    }
  }
  holdBulkSend(deps, true)
  deps.log.error('bulk send is disabled until its access code migration succeeds (routes answer 503, no rows are sent)')
  return false
}
