import { isPastExpiry, signerTurn } from '@quillsign/core/envelope'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../platform/db'
import { AppError, invalidState } from '../../platform/errors'
import { loadRecipients, type EnvelopeRow, type RecipientRow } from '../envelopes/load'
import { envelopes } from '../envelopes/schema'
import { closedMessage, type SignerContext } from './resolve'
import { signingTokens } from './schema'

// Commit-time revalidation of signer authority (tasks #62, #82). The SignerContext is a snapshot taken when
// the request started; mark decoding and storage happen after it, so the sender may void, a decline or
// expiry may end the envelope, or a recipient correction may revoke this link in between. Every signer
// write re-reads its authority here, inside its own transaction, against the commit clock.

export interface SignerAuthority {
  envelope: EnvelopeRow
  recipient: RecipientRow
  recipients: RecipientRow[]
}

const superseded = () => new AppError('token_invalid', 'This signing link was replaced. Use the newest link from your email.')

/**
 * Lock the envelope row and reload envelope, token and recipients inside `tx`. Throws:
 * - 404 token_invalid when the link was revoked or the recipient was corrected to someone else,
 * - 410 token_expired when the link itself expired,
 * - 409 invalid_state when this recipient already signed or declined (a retried submit, §10.5),
 * - 410 envelope_closed when the envelope is no longer out for signature or its expiry passed,
 * - the routing error from signerTurn when it is not this recipient's turn.
 */
export async function lockSignerAuthority(tx: Tx, ctx: SignerContext, now: Date): Promise<SignerAuthority> {
  // A self-assignment is a real write: it takes the SQLite write lock (or the Postgres row lock) before we
  // read, so a concurrent void/decline/expiry either committed already or waits for us.
  const [envelope] = await tx
    .update(envelopes)
    .set({ updatedAt: sql`${envelopes.updatedAt}` })
    .where(eq(envelopes.id, ctx.envelope.id))
    .returning()
  if (!envelope) throw superseded()

  const [token] = await tx.select().from(signingTokens).where(eq(signingTokens.id, ctx.tokenId)).limit(1)
  if (!token || token.revokedAt || token.recipientId !== ctx.recipient.id) throw superseded()
  if (now.getTime() > token.expiresAt.getTime() && envelope.status === 'sent') throw new AppError('token_expired', 'This signing link has expired.')

  const recipients = await loadRecipients(tx, envelope.id)
  const recipient = recipients.find((r) => r.id === ctx.recipient.id)
  // Corrections revoke the token, so this is defence in depth: the person and credential must be the ones
  // this request was authorized for.
  if (!recipient || recipient.email !== ctx.recipient.email || recipient.accessCodeHash !== ctx.recipient.accessCodeHash) throw superseded()

  if (recipient.status === 'signed') throw invalidState('You have already finished this document.')
  if (recipient.status === 'declined') throw invalidState('You declined to sign this document.')
  if (envelope.status !== 'sent') throw new AppError('envelope_closed', closedMessage(envelope.status))
  if (isPastExpiry(envelope.status, envelope.expiresAt, now)) throw new AppError('envelope_closed', closedMessage('expired'))

  const turn = signerTurn({ envelopeStatus: envelope.status, expiresAt: envelope.expiresAt, now, recipient, recipients })
  if (!turn.ok) throw new AppError(turn.code, turn.message)
  return { envelope, recipient, recipients }
}
