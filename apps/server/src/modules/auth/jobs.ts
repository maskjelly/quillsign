import type { Job } from '../../platform/jobs'
import { purgeExpired } from './service'

/** Hourly: delete expired sessions and long-expired reset/verification tokens. Registered in main.ts. */
export const authCleanupJob: Job = {
  name: 'auth.cleanup',
  everyMs: 60 * 60 * 1000,
  run: (deps) => purgeExpired(deps),
}
