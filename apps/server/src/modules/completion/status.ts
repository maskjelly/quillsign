import type { CompletionProblem } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db'
import { envelopeCompletions } from './schema'

// What the sender sees about a completion that stopped (task #117). Imported by envelopes/serialize, so it must
// not import completion/service (which imports envelopes).

export const MAX_COMPLETION_ATTEMPTS = 5

const MESSAGES: Record<CompletionProblem['reason'], string> = {
  unrenderable:
    'Everyone signed, but the completed PDF could not be produced because a document’s form fields cannot be flattened. Void this envelope and send it again with a flattened copy of the document (for example, printed to PDF).',
  integrity:
    'Everyone signed, but a stored file no longer matches the fingerprint recorded when it was sent, so the envelope was not completed. Contact your Quillsign administrator.',
  gave_up: 'Everyone signed, but producing the completed PDF failed repeatedly. Contact your Quillsign administrator.',
}

/** The stopped completion of a `sent` envelope, or null when completion is pending, running or not due. */
export async function completionProblemFor(
  db: Db | Tx,
  envelope: { id: string; status: string; completionAttempts: number },
  now: Date,
): Promise<CompletionProblem | null> {
  if (envelope.status !== 'sent') return null
  const [c] = await db.select().from(envelopeCompletions).where(eq(envelopeCompletions.envelopeId, envelope.id)).limit(1)
  if (c?.failure) {
    return {
      reason: c.failure,
      message: MESSAGES[c.failure],
      documentId: c.failure === 'unrenderable' ? c.failedDocumentId : null,
      since: c.updatedAt.toISOString(),
    }
  }
  const leaseLive = !!c?.leaseId && !!c.leaseUntil && c.leaseUntil.getTime() > now.getTime()
  if (c && envelope.completionAttempts >= MAX_COMPLETION_ATTEMPTS && !leaseLive) {
    return { reason: 'gave_up', message: MESSAGES.gave_up, documentId: null, since: c.updatedAt.toISOString() }
  }
  return null
}
