import { and, eq, exists, lt, notExists, sql, type SQL } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { registerJob, registeredJobs } from '../../platform/jobs'
import { envelopes, recipients } from '../envelopes/schema'
import { expireDueEnvelopes } from '../envelopes/service'
import { completeEnvelope, MAX_COMPLETION_ATTEMPTS } from './service'

// Background jobs of the envelope lifecycle (docs/ARCHITECTURE.md §4.1, §6.5):
// - completion retry, every minute: `sent` envelopes whose signers all signed (crash safety, < 5 attempts);
// - expiry sweep, every 5 minutes: `sent` envelopes past expires_at become `expired`.

export async function retryPendingCompletions(deps: Deps): Promise<number> {
  const signerOf = (cond: SQL) =>
    deps.db.select({ one: sql`1` }).from(recipients).where(and(eq(recipients.envelopeId, envelopes.id), eq(recipients.role, 'signer'), cond))
  const pending = await deps.db
    .select({ id: envelopes.id })
    .from(envelopes)
    .where(
      and(
        eq(envelopes.status, 'sent'),
        lt(envelopes.completionAttempts, MAX_COMPLETION_ATTEMPTS),
        exists(signerOf(eq(recipients.status, 'signed'))),
        notExists(signerOf(sql`${recipients.status} <> 'signed'`)),
      ),
    )
    .limit(20)
  for (const { id } of pending) {
    try {
      await completeEnvelope(deps, id)
    } catch (err) {
      deps.log.error('completion retry failed', { envelopeId: id, err })
    }
  }
  return pending.length
}

/** Register both jobs (idempotent). Call once from main.ts before startJobs(). */
export function registerEnvelopeJobs(): void {
  const names = new Set(registeredJobs().map((j) => j.name))
  if (!names.has('completion-retry')) registerJob({ name: 'completion-retry', everyMs: 60_000, run: async (deps) => void (await retryPendingCompletions(deps)) })
  if (!names.has('envelope-expiry')) registerJob({ name: 'envelope-expiry', everyMs: 5 * 60_000, run: async (deps) => void (await expireDueEnvelopes(deps)) })
}
