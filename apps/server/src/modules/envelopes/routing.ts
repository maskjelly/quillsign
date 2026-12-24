import { eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { recordEvent, runInTx, SYSTEM_ACTOR, NO_REQUEST, type Actor, type RequestMeta } from '../audit/service'
import { notifySignRequest, type SignRequestVariant } from '../notifications/notify'
import { issueSigningToken, signLink } from '../signing/tokens'
import type { EnvelopeRow, RecipientRow } from './load'
import { invitableRecipients } from '@quillsign/core/envelope'
import { recipients } from './schema'

// Routing (docs/ARCHITECTURE.md §4.2): invite every pending signer of the current step, inside the caller's
// transaction. Mail goes out only after commit, via the returned AfterCommit callbacks.

export type AfterCommit = () => Promise<void>

export async function runAfterCommit(tasks: AfterCommit[]): Promise<void> {
  for (const t of tasks) await t()
}

export interface SignMailInput {
  variant: SignRequestVariant
  envelope: EnvelopeRow
  sender: { name: string; email: string }
  recipient: RecipientRow
  token: string
}

/** Send one signing-link mail; on failure append recipient.email_failed in its own transaction. */
export function signMailTask(deps: Deps, input: SignMailInput): AfterCommit {
  return async () => {
    const { envelope, recipient } = input
    if (recipient.delivery === 'embedded') return // signs inside the sender's app (ee): never emailed a signing link
    const ok = await notifySignRequest(deps, {
      variant: input.variant,
      envelope,
      sender: input.sender,
      recipient,
      signUrl: signLink(deps.config.appUrl, input.token),
      hasAccessCode: recipient.accessCodeHash !== null,
      expiresAt: envelope.expiresAt,
      branding: await deps.hooks.branding(envelope.workspaceId).catch(() => null),
    })
    if (!ok) {
      await runInTx(deps.db, (tx) =>
        recordEvent(deps, tx, {
          envelopeId: envelope.id,
          type: 'recipient.email_failed',
          actor: SYSTEM_ACTOR,
          meta: NO_REQUEST,
          data: { recipientId: recipient.id, recipientName: recipient.name, email: recipient.email, kind: input.variant },
        }),
      ).catch((err) => deps.log.error('could not audit email failure', { envelopeId: envelope.id, err }))
    }
  }
}

/**
 * Invite the current routing step: pending -> sent, fresh token, audit recipient.invited, mail after commit.
 * `recipientsNow` must reflect the state inside this transaction (including a just-signed recipient).
 */
export async function inviteCurrentStep(
  deps: Deps,
  tx: Db | Tx,
  input: {
    envelope: EnvelopeRow
    sender: { name: string; email: string }
    recipientsNow: RecipientRow[]
    actor: Actor
    meta: RequestMeta
    variant: 'invite' | 'your_turn'
  },
): Promise<AfterCommit[]> {
  const { envelope } = input
  if (!envelope.expiresAt) throw new Error('inviteCurrentStep: envelope has no expires_at (not sent?)')
  const now = deps.clock()
  const tasks: AfterCommit[] = []
  for (const r of invitableRecipients(input.recipientsNow)) {
    await tx.update(recipients).set({ status: 'sent', invitedAt: now, updatedAt: now }).where(eq(recipients.id, r.id))
    const embedded = r.delivery === 'embedded'
    await recordEvent(deps, tx, {
      envelopeId: envelope.id,
      type: 'recipient.invited',
      actor: input.actor,
      meta: input.meta,
      data: { recipientId: r.id, recipientName: r.name, email: r.email, routingOrder: r.routingOrder, ...(embedded ? { delivery: 'embedded' } : {}) },
    })
    // Embedded recipients (ee) get no link and no mail: the sender's app opens an embedded session for them.
    if (embedded) continue
    const token = await issueSigningToken(deps, tx, { envelopeId: envelope.id, recipientId: r.id, expiresAt: envelope.expiresAt })
    const invited: RecipientRow = { ...r, status: 'sent', invitedAt: now, updatedAt: now }
    tasks.push(signMailTask(deps, { variant: input.variant, envelope, sender: input.sender, recipient: invited, token }))
  }
  return tasks
}
