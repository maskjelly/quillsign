import type { Deps } from '../../platform/context'
import { registerJob, registeredJobs } from '../../platform/jobs'
import { envelopes } from '../envelopes/schema'
import { expireDueEnvelopes } from '../envelopes/service'
import { dispatchCompletionMail } from './mail'
import { completeEnvelope, completionDueWhere } from './service'

// Background jobs of the envelope lifecycle (docs/ARCHITECTURE.md §4.1, §6.5):
// - completion retry, every minute: `sent` envelopes whose signers all signed and that no live attempt holds
//   (crash safety, < MAX_COMPLETION_ATTEMPTS, never after an integrity failure);
// - completion mail, every minute: due rows of the completion-mail outbox (failed or interrupted deliveries);
// - expiry sweep, every 5 minutes: `sent` envelopes past expires_at, with a signer still to sign, become `expired`.

export async function retryPendingCompletions(deps: Deps): Promise<number> {
  const pending = await deps.db.select({ id: envelopes.id }).from(envelopes).where(completionDueWhere(deps.db, deps.clock())).limit(20)
  for (const { id } of pending) {
    try {
      await completeEnvelope(deps, id)
    } catch (err) {
      deps.log.error('completion retry failed', { envelopeId: id, err })
    }
  }
  return pending.length
}

/** Register the lifecycle jobs (idempotent). Call once from main.ts before startJobs(). */
export function registerEnvelopeJobs(): void {
  const names = new Set(registeredJobs().map((j) => j.name))
  if (!names.has('completion-retry')) registerJob({ name: 'completion-retry', everyMs: 60_000, run: async (deps) => void (await retryPendingCompletions(deps)) })
  if (!names.has('completion-mail')) registerJob({ name: 'completion-mail', everyMs: 60_000, run: async (deps) => void (await dispatchCompletionMail(deps)) })
  if (!names.has('envelope-expiry')) registerJob({ name: 'envelope-expiry', everyMs: 5 * 60_000, run: async (deps) => void (await expireDueEnvelopes(deps)) })
}
