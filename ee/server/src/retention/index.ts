import type { AppEnv, Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import { retentionRoutes } from './routes'
import { legalHolds, retentionPolicies } from './schema'
import { createRetentionHook } from './service'

// ee document retention (task #100): workspace retention policies + legal hold. The community retention job
// reads both through deps.hooks.retention.

export const retentionSchema = { retentionPolicies, legalHolds }

export function registerRetention(app: Hono<AppEnv>, deps: Deps): void {
  deps.hooks.retention = createRetentionHook(deps)
  app.route('/api/ee/retention', retentionRoutes(deps))
}
