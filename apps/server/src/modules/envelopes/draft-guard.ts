import { and, eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Tx } from '../../platform/db'
import { invalidState } from '../../platform/errors'
import { envelopes } from './schema'

// Draft edits race send: the route's pre-transaction row may already be stale when the edit commits
// (code-review #63, security #81). Every draft-edit transaction must start with claimDraft: a conditional
// write on the envelope row, so the check and the write lock are one step (SQLite takes the database write
// lock, Postgres the row lock) and a send that committed first makes the edit fail instead of mutating
// recipients, fields or documents that the envelope.sent audit event already froze.

/** Inside a transaction: bump updated_at if and only if the envelope is still a draft; 409 otherwise. */
export async function claimDraft(deps: Pick<Deps, 'clock'>, tx: Tx, envelopeId: string): Promise<void> {
  const claimed = await tx
    .update(envelopes)
    .set({ updatedAt: deps.clock() })
    .where(and(eq(envelopes.id, envelopeId), eq(envelopes.status, 'draft')))
    .returning({ id: envelopes.id })
  if (claimed.length === 0) throw invalidState('Only draft envelopes can be changed.')
}
