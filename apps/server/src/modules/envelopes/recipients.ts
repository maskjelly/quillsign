import { newId } from '@quillsign/core'
import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { hashPassword } from '../../platform/crypto'
import { AppError, invalidState, notFound, validationFailed } from '../../platform/errors'
import { recordEvent, runInTx, userActor, type RequestMeta } from '../audit/service'
import { users } from '../auth/schema'
import { entitlementsFor } from '../entitlements/index'
import { consents, signerSessions } from '../signing/schema'
import { issueSigningToken, revokeRecipientTokens } from '../signing/tokens'
import { loadAggregate, loadRecipients, type EnvelopeRow, type RecipientRow } from './load'
import type { correctRecipientRequestSchema, putRecipientsRequestSchema } from '@quillsign/core/api/schemas'
import { runAfterCommit, signMailTask } from './routing'
import { nextColorIndex } from '@quillsign/core/envelope'
import { isRecipientsTurn } from './serialize'
import { claimDraft } from './draft-guard'
import { assertDraft } from './service'
import { envelopes, fields, recipients } from './schema'

// Recipients (docs/ARCHITECTURE.md §4.2, §10.4): full-replace PUT in draft; correct (draft: plain edit, sent:
// revoke + re-invite); remind (new extra token); invitation mail max 1/hour per recipient across reminders and
// corrections; sign-link for a sender who is also a signer.

type PutInput = z.output<typeof putRecipientsRequestSchema>

export interface PutRecipientsOptions {
  /** Per recipient (same index): an access-code verifier already made with hashPassword, used instead of hashing
   * `accessCode` (ee bulk send stores only verifiers, never plaintext codes). null clears the code. */
  accessCodeHashes?: (string | null | undefined)[]
}

export async function putRecipients(deps: Deps, env: EnvelopeRow, input: PutInput, opts: PutRecipientsOptions = {}): Promise<void> {
  assertDraft(env)
  const seen = new Map<string, number>()
  for (const [i, r] of input.recipients.entries()) {
    const prev = seen.get(r.email)
    if (prev !== undefined) {
      throw validationFailed([{ path: `recipients.${i}.email`, message: `This email is already used by recipient ${prev + 1}.` }])
    }
    seen.set(r.email, i)
  }
  // Hash new access codes before the transaction (scrypt is slow).
  const preHashed = opts.accessCodeHashes
  const codeHashes = await Promise.all(
    input.recipients.map((r, i) => {
      const given = preHashed?.[i]
      if (given !== undefined) return given
      return typeof r.accessCode === 'string' ? hashPassword(r.accessCode) : null
    }),
  )

  await runInTx(deps.db, async (tx) => {
    await claimDraft(deps, tx, env.id)
    const existing = await loadRecipients(tx, env.id)
    const byId = new Map(existing.map((r) => [r.id, r]))
    for (const [i, r] of input.recipients.entries()) {
      if (r.id && !byId.has(r.id)) throw validationFailed([{ path: `recipients.${i}.id`, message: 'Unknown recipient id.' }])
    }
    const keep = new Set(input.recipients.flatMap((r) => (r.id ? [r.id] : [])))
    const removed = existing.filter((r) => !keep.has(r.id)).map((r) => r.id)
    if (removed.length) {
      await tx.delete(fields).where(inArray(fields.recipientId, removed))
      await tx.delete(recipients).where(inArray(recipients.id, removed))
    }
    const used = existing.filter((r) => keep.has(r.id)).map((r) => r.colorIndex)
    const now = deps.clock()
    for (const [i, r] of input.recipients.entries()) {
      const accessCodeHash = r.accessCode === undefined && preHashed?.[i] === undefined ? undefined : codeHashes[i]
      if (r.id) {
        const prev = byId.get(r.id)!
        await tx
          .update(recipients)
          .set({
            name: r.name,
            email: r.email,
            role: r.role,
            routingOrder: r.routingOrder,
            position: i,
            ...(accessCodeHash !== undefined ? { accessCodeHash, accessCodeFailures: 0 } : {}),
            updatedAt: now,
          })
          .where(eq(recipients.id, prev.id))
        if (prev.role === 'signer' && r.role === 'cc') await tx.delete(fields).where(eq(fields.recipientId, prev.id))
      } else {
        const colorIndex = r.colorIndex !== undefined && !used.includes(r.colorIndex) ? r.colorIndex : nextColorIndex(used)
        used.push(colorIndex)
        await tx.insert(recipients).values({
          id: newId('rcp'),
          envelopeId: env.id,
          name: r.name,
          email: r.email,
          role: r.role,
          routingOrder: r.routingOrder,
          position: i,
          colorIndex,
          status: 'pending',
          accessCodeHash: accessCodeHash ?? null,
          createdAt: now,
          updatedAt: now,
        })
      }
    }
  })
}

async function getRecipient(db: Db | Tx, envelopeId: string, recipientId: string): Promise<RecipientRow> {
  const [r] = await db
    .select()
    .from(recipients)
    .where(and(eq(recipients.id, recipientId), eq(recipients.envelopeId, envelopeId)))
    .limit(1)
  if (!r) throw notFound('Recipient not found.')
  return r
}

/** Conditional write on the envelope row, first in the transaction: re-reads state and takes the write lock. */
async function claimEnvelope(deps: Pick<Deps, 'clock'>, tx: Tx, envelopeId: string, allowed: EnvelopeRow['status'][]): Promise<EnvelopeRow | null> {
  const [row] = await tx
    .update(envelopes)
    .set({ updatedAt: deps.clock() })
    .where(and(eq(envelopes.id, envelopeId), inArray(envelopes.status, allowed)))
    .returning()
  return row ?? null
}

function isOverdue(env: EnvelopeRow, now: Date): boolean {
  return env.status === 'sent' && env.expiresAt !== null && env.expiresAt.getTime() <= now.getTime()
}

/** Invitation mail (reminder or corrected re-invite) to one recipient: at most one per hour (#70, #96). */
const DELIVERY_INTERVAL_MS = 60 * 60 * 1000

function deliveryCooldown(lastRemindedAt: Date | null, now: Date): AppError | null {
  if (!lastRemindedAt || now.getTime() - lastRemindedAt.getTime() >= DELIVERY_INTERVAL_MS) return null
  const wait = Math.ceil((lastRemindedAt.getTime() + DELIVERY_INTERVAL_MS - now.getTime()) / 1000)
  return new AppError('rate_limited', 'This recipient was emailed less than an hour ago. Try again later.', undefined, { 'Retry-After': String(wait) })
}

/**
 * Reserve the recipient's delivery window inside the write transaction: a conditional update on
 * last_reminded_at, so of two overlapping requests exactly one wins and the other gets 429.
 */
async function claimDeliveryWindow(tx: Tx, r: RecipientRow, now: Date): Promise<RecipientRow> {
  const cooldown = deliveryCooldown(r.lastRemindedAt, now)
  if (cooldown) throw cooldown
  const cutoff = new Date(now.getTime() - DELIVERY_INTERVAL_MS)
  const [row] = await tx
    .update(recipients)
    .set({ lastRemindedAt: now, updatedAt: now })
    .where(and(eq(recipients.id, r.id), or(isNull(recipients.lastRemindedAt), lte(recipients.lastRemindedAt, cutoff))))
    .returning()
  if (!row) throw deliveryCooldown(now, now)!
  return row
}

const FINISHED = new Set<RecipientRow['status']>(['signed', 'declined'])

export async function correctRecipient(
  deps: Deps,
  auth: AuthContext,
  meta: RequestMeta,
  env: EnvelopeRow,
  recipientId: string,
  input: z.output<typeof correctRecipientRequestSchema>,
): Promise<void> {
  // Fast-path checks on pre-transaction rows; all of them are repeated against current rows in the transaction.
  if (env.status !== 'draft' && env.status !== 'sent') throw invalidState('Recipients can only be corrected while the envelope is a draft or out for signature.')
  const before = await getRecipient(deps.db, env.id, recipientId)
  if (FINISHED.has(before.status)) throw invalidState('This recipient has already finished.')
  const accessCodeHash = input.accessCode === undefined ? undefined : input.accessCode === null ? null : await hashPassword(input.accessCode)

  const tasks = await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    // Code-review #64: reload envelope and recipient inside the transaction. A signature, decline, consent,
    // void, completion or send that committed first is seen here, before identity, consent or links change.
    const current = await claimEnvelope(deps, tx, env.id, ['draft', 'sent'])
    if (!current || isOverdue(current, now)) throw invalidState('Recipients can only be corrected while the envelope is a draft or out for signature.')
    const r = await getRecipient(tx, env.id, recipientId)
    if (FINISHED.has(r.status)) throw invalidState('This recipient has already finished.')
    const [consent] = await tx.select({ id: consents.id }).from(consents).where(eq(consents.recipientId, r.id)).limit(1)
    // Consent is evidence of who agreed to sign electronically: never delete it, never re-point it at a new identity.
    if (consent) throw invalidState('This recipient has already agreed to sign electronically and can no longer be corrected. Void the envelope and send a new one instead.')

    const name = input.name ?? r.name
    const email = input.email ?? r.email
    const others = (await loadRecipients(tx, env.id)).filter((o) => o.id !== r.id)
    if (others.some((o) => o.email === email)) throw validationFailed([{ path: 'email', message: 'Another recipient already uses this email.' }])
    const emailChanged = email !== r.email
    const patch: Partial<typeof recipients.$inferInsert> = { name, email, accessCodeFailures: 0, updatedAt: now }
    if (accessCodeHash !== undefined) patch.accessCodeHash = accessCodeHash

    if (current.status === 'draft') {
      await tx.update(recipients).set(patch).where(eq(recipients.id, r.id))
      return []
    }

    // Invited recipients get a fresh link by mail: that shares the reminder window (#96), claimed first so a
    // refused correction changes nothing.
    // ee embedded signers are never emailed: the sender's app opens a new embedded session instead.
    const reinvite = (r.status === 'sent' || r.status === 'viewed') && r.delivery !== 'embedded'
    if (reinvite) await claimDeliveryWindow(tx, r, now)

    // sent: old links die; a changed email means a different person, who must view afresh.
    await revokeRecipientTokens(deps, tx, r.id)
    await tx.delete(signerSessions).where(eq(signerSessions.recipientId, r.id))
    if (emailChanged && r.status === 'viewed') Object.assign(patch, { status: 'sent', viewedAt: null })
    await tx.update(recipients).set(patch).where(eq(recipients.id, r.id))
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'recipient.corrected',
      actor: userActor(auth),
      meta,
      data: {
        recipientId: r.id,
        recipientName: name,
        oldName: r.name,
        newName: name,
        oldEmail: r.email,
        newEmail: email,
        accessCodeChanged: accessCodeHash !== undefined,
      },
    })
    if (!reinvite) return [] // not invited yet: they get a link when their turn comes
    const token = await issueSigningToken(deps, tx, { envelopeId: env.id, recipientId: r.id, expiresAt: current.expiresAt! })
    const agg = await loadAggregate(tx, current)
    const updated = agg.recipients.find((x) => x.id === r.id)!
    return [signMailTask(deps, { variant: 'corrected', envelope: agg.envelope, sender: agg.sender, recipient: updated, token })]
  })
  await runAfterCommit(tasks)
}

const EMBEDDED_NO_MAIL = 'This recipient signs inside your app, so Quillsign does not email them. Open a new embedded signing session instead.'

export async function remindRecipient(deps: Deps, auth: AuthContext, meta: RequestMeta, env: EnvelopeRow, recipientId: string): Promise<RecipientRow> {
  if (env.status !== 'sent') throw invalidState('Reminders can only be sent while the envelope is out for signature.')
  const before = await getRecipient(deps.db, env.id, recipientId)
  if (before.role !== 'signer' || (before.status !== 'sent' && before.status !== 'viewed')) throw invalidState('This recipient is not waiting to sign.')
  if (before.delivery === 'embedded') throw invalidState(EMBEDDED_NO_MAIL)
  const early = deliveryCooldown(before.lastRemindedAt, deps.clock())
  if (early) throw early

  // Code-review #70: status, expiry and cooldown are re-checked inside the write transaction and the
  // reminder is claimed with a conditional update, so concurrent requests send one mail and nothing is
  // mailed once the envelope completed, was voided or expired.
  const { task, updated } = await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const current = await claimEnvelope(deps, tx, env.id, ['sent'])
    if (!current || isOverdue(current, now)) throw invalidState('Reminders can only be sent while the envelope is out for signature.')
    const r = await getRecipient(tx, env.id, recipientId)
    if (r.role !== 'signer' || (r.status !== 'sent' && r.status !== 'viewed')) throw invalidState('This recipient is not waiting to sign.')
    if (r.delivery === 'embedded') throw invalidState(EMBEDDED_NO_MAIL)
    const row = await claimDeliveryWindow(tx, r, now)
    const token = await issueSigningToken(deps, tx, { envelopeId: env.id, recipientId: r.id, expiresAt: current.expiresAt! })
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'recipient.reminded',
      actor: userActor(auth),
      meta,
      data: { recipientId: r.id, recipientName: r.name, email: r.email },
    })
    const agg = await loadAggregate(tx, current)
    return { updated: row, task: signMailTask(deps, { variant: 'reminder', envelope: agg.envelope, sender: agg.sender, recipient: row, token }) }
  })
  await task()
  return updated
}

/**
 * "Sign now" for a sender who is also a signer whose turn it is: a fresh token for that recipient.
 * Security #80: the link carries the recipient's signing authority, so the caller must prove control of the
 * recipient's mailbox the way the emailed invitation would: an interactive session (not an API key, unless
 * the workspace has embedded signing) of a non-viewer whose account email is verified. Everyone else signs
 * through the emailed link.
 */
export async function issueSenderSignLink(deps: Deps, auth: AuthContext, env: EnvelopeRow): Promise<string> {
  if (env.status !== 'sent') throw new AppError('not_your_turn', 'There is nothing for you to sign on this envelope.')
  if (auth.role === 'viewer') throw new AppError('forbidden', 'Viewers cannot sign from the dashboard. Use the link in your invitation email.')
  if (auth.apiKeyId) {
    const ent = await entitlementsFor(deps, env.workspaceId)
    if (!ent.has('embedded_signing')) throw new AppError('forbidden', 'Signing links cannot be created with an API key on this plan.')
  } else if (!auth.sessionId) {
    throw new AppError('forbidden', 'Sign in to sign from the dashboard.')
  }
  const [me] = await deps.db.select({ verifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, auth.userId)).limit(1)
  if (!me?.verifiedAt) {
    throw new AppError('forbidden', 'Confirm your email address to sign from the dashboard, or use the link in your invitation email.')
  }
  const all = await loadRecipients(deps.db, env.id)
  const mine = all.find((r) => r.email === auth.email.toLowerCase() && isRecipientsTurn(r, all))
  if (!mine) throw new AppError('not_your_turn', 'It is not your turn to sign this envelope.')
  return issueSigningToken(deps, deps.db, { envelopeId: env.id, recipientId: mine.id, expiresAt: env.expiresAt!, purpose: 'account' })
}
