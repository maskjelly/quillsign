import { authCleanupJob } from './modules/auth/jobs'
import { registerEnvelopeJobs } from './modules/completion/jobs'
import { registerOpsJobs } from './modules/ops/jobs'
import { automaticRemindersJob } from './modules/reminders/job'
import { retentionJob } from './modules/retention/job'
import { registerWebhookJobs } from './modules/webhooks/jobs'
import type { Config } from './platform/config'
import { registeredJobs, registerJob } from './platform/jobs'

/** Register every community background job (plugins register theirs in register()). Shared by main.ts and the Vercel entries. */
export function registerCoreJobs(config: Config): void {
  if (!registeredJobs().some((j) => j.name === authCleanupJob.name)) registerJob(authCleanupJob)
  registerEnvelopeJobs()
  if (!registeredJobs().some((j) => j.name === automaticRemindersJob.name)) registerJob(automaticRemindersJob)
  if (!registeredJobs().some((j) => j.name === retentionJob.name)) registerJob(retentionJob)
  registerWebhookJobs()
  registerOpsJobs(config)
}
