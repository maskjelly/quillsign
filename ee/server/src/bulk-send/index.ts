import { registeredJobs, registerJob, type AppEnv, type Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import { BULK_SEND_JOB, bulkSendJob } from './job'
import { bulkSendRoutes } from './routes'
import { bulkSendEvents, bulkSendRows, bulkSends } from './schema'

// Bulk send (Team plan, 'bulk_send' entitlement; task #60): one template + a CSV row per envelope.
// API: /api/ee/bulk-sends (routes.ts). Rows are sent by the background job in job.ts.

export const bulkSendSchema = { bulkSends, bulkSendRows, bulkSendEvents }

export function registerBulkSend(app: Hono<AppEnv>, deps: Deps): void {
  app.route('/api/ee/bulk-sends', bulkSendRoutes(deps))
  // The job registry is process-wide; test apps register the plugin many times.
  if (!registeredJobs().some((j) => j.name === BULK_SEND_JOB)) registerJob(bulkSendJob)
}

export { processBulkSends } from './job'
export { migrateBulkSendAccessCodes } from './service'
