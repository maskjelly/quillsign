import type { RecipientDelivery } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { revokeRecipientTokens } from '../signing/tokens'
import { recipients } from './schema'

// Recipient delivery (decision commercial:embedded-signing). 'email' (default): signing links go out by mail.
// 'embedded' (ee embedded signing, docs/EMBEDDING.md): the sender's app opens short-lived embedded sessions;
// routing, reminders and corrections never mail a signing link (envelopes/routing.ts signMailTask).

/** Set a recipient's delivery inside the caller's transaction. Switching to 'embedded' revokes emailed links. */
export async function setRecipientDelivery(deps: Pick<Deps, 'clock'>, tx: Db | Tx, recipientId: string, delivery: RecipientDelivery): Promise<void> {
  const now = deps.clock()
  await tx.update(recipients).set({ delivery, updatedAt: now }).where(eq(recipients.id, recipientId))
  if (delivery === 'embedded') await revokeRecipientTokens(deps, tx, recipientId)
}
