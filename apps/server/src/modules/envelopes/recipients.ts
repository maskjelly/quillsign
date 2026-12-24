import { newId } from '@quillsign/core'
import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import { hashPassword } from '../../platform/crypto'
import { AppError, invalidState, notFound, validationFailed } from '../../platform/errors'
import { recordEvent, runInTx, userActor, type RequestMeta } from '../audit/service'
import { consents, signerSessions } from '../signing/schema'
import { issueSigningToken, revokeRecipientTokens } from '../signing/tokens'
import { loadAggregate, loadRecipients, type EnvelopeRow, type RecipientRow } from './load'
import type { correctRecipientRequestSchema, putRecipientsRequestSchema } from '@quillsign/core/api/schemas'
import { runAfterCommit, signMailTask } from './routing'
import { nextColorIndex } from '@quillsign/core/envelope'
import { isRecipientsTurn } from './serialize'
import { assertDraft, touch } from './service'
import { fields, recipients } from './schema'

// Recipients (docs/ARCHITECTURE.md §4.2, §10.4): full-replace PUT in draft; correct (draft: plain edit, sent:
// revoke + re-invite); remind (new extra token, max 1/hour); sign-link for a sender who is also a signer.

type PutInput = z.output<typeof putRecipientsRequestSchema>

export async function putRecipients(deps: Deps, env: EnvelopeRow, input: PutInput): Promise<void> {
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
  const codeHashes = await Promise.all(input.recipients.map((r) => (typeof r.accessCode === 'string' ? hashPassword(r.accessCode) : null)))

  await runInTx(deps.db, async (tx) => {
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
      const accessCodeHash = r.accessCode === undefined ? undefined : codeHashes[i]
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
    await touch(deps, tx, env.id)
  })
}

async function getRecipient(deps: Deps, envelopeId: string, recipientId: string): Promise<RecipientRow> {
  const [r] = await deps.db
    .select()
    .from(recipients)
    .where(and(eq(recipients.id, recipientId), eq(recipients.envelopeId, envelopeId)))
    .limit(1)
  if (!r) throw notFound('Recipient not found.')
  return r
}

export async function correctRecipient(
  deps: Deps,
  auth: AuthContext,
  meta: RequestMeta,
  env: EnvelopeRow,
  recipientId: string,
  input: z.output<typeof correctRecipientRequestSchema>,
): Promise<void> {
  const r = await getRecipient(deps, env.id, recipientId)
  if (env.status !== 'draft' && env.status !== 'sent') throw invalidState('Recipients can only be corrected while the envelope is a draft or out for signature.')
  if (r.status === 'signed' || r.status === 'declined') throw invalidState('This recipient has already finished.')
  const accessCodeHash = input.accessCode === undefined ? undefined : input.accessCode === null ? null : await hashPassword(input.accessCode)
  const name = input.name ?? r.name
  const email = input.email ?? r.email

  const tasks = await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const others = (await loadRecipients(tx, env.id)).filter((o) => o.id !== r.id)
    if (others.some((o) => o.email === email)) throw validationFailed([{ path: 'email', message: 'Another recipient already uses this email.' }])
    const emailChanged = email !== r.email
    const patch: Partial<typeof recipients.$inferInsert> = { name, email, accessCodeFailures: 0, updatedAt: now }
    if (accessCodeHash !== undefined) patch.accessCodeHash = accessCodeHash

    if (env.status === 'draft') {
      await tx.update(recipients).set(patch).where(eq(recipients.id, r.id))
      await touch(deps, tx, env.id)
      return []
    }

    // sent: old links die; a changed email means a different person, who must view and consent afresh.
    await revokeRecipientTokens(deps, tx, r.id)
    await tx.delete(signerSessions).where(eq(signerSessions.recipientId, r.id))
    if (emailChanged) {
      await tx.delete(consents).where(eq(consents.recipientId, r.id))
      if (r.status === 'viewed') Object.assign(patch, { status: 'sent', viewedAt: null })
    }
    await tx.update(recipients).set(patch).where(eq(recipients.id, r.id))
    await touch(deps, tx, env.id)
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
    if (r.status !== 'sent' && r.status !== 'viewed') return [] // not invited yet: they get a link when their turn comes
    const token = await issueSigningToken(deps, tx, { envelopeId: env.id, recipientId: r.id, expiresAt: env.expiresAt! })
    const agg = await loadAggregate(tx, env.id)
    const updated = agg.recipients.find((x) => x.id === r.id)!
    return [signMailTask(deps, { variant: 'corrected', envelope: agg.envelope, sender: agg.sender, recipient: updated, token })]
  })
  await runAfterCommit(tasks)
}

const REMIND_INTERVAL_MS = 60 * 60 * 1000

export async function remindRecipient(deps: Deps, auth: AuthContext, meta: RequestMeta, env: EnvelopeRow, recipientId: string): Promise<RecipientRow> {
  if (env.status !== 'sent') throw invalidState('Reminders can only be sent while the envelope is out for signature.')
  const r = await getRecipient(deps, env.id, recipientId)
  if (r.role !== 'signer' || (r.status !== 'sent' && r.status !== 'viewed')) throw invalidState('This recipient is not waiting to sign.')
  const now = deps.clock()
  if (r.lastRemindedAt && now.getTime() - r.lastRemindedAt.getTime() < REMIND_INTERVAL_MS) {
    const wait = Math.ceil((r.lastRemindedAt.getTime() + REMIND_INTERVAL_MS - now.getTime()) / 1000)
    throw new AppError('rate_limited', 'A reminder was sent less than an hour ago.', undefined, { 'Retry-After': String(wait) })
  }
  const { task, updated } = await runInTx(deps.db, async (tx) => {
    const [row] = await tx.update(recipients).set({ lastRemindedAt: now, updatedAt: now }).where(eq(recipients.id, r.id)).returning()
    const token = await issueSigningToken(deps, tx, { envelopeId: env.id, recipientId: r.id, expiresAt: env.expiresAt! })
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'recipient.reminded',
      actor: userActor(auth),
      meta,
      data: { recipientId: r.id, recipientName: r.name, email: r.email },
    })
    const agg = await loadAggregate(tx, env.id)
    return { updated: row!, task: signMailTask(deps, { variant: 'reminder', envelope: agg.envelope, sender: agg.sender, recipient: row!, token }) }
  })
  await task()
  return updated
}

/** "Sign now" for a sender who is also a signer whose turn it is: a fresh token for that recipient. */
export async function issueSenderSignLink(deps: Deps, auth: AuthContext, env: EnvelopeRow): Promise<string> {
  if (env.status !== 'sent') throw new AppError('not_your_turn', 'There is nothing for you to sign on this envelope.')
  const all = await loadRecipients(deps.db, env.id)
  const mine = all.find((r) => r.email === auth.email.toLowerCase() && isRecipientsTurn(r, all))
  if (!mine) throw new AppError('not_your_turn', 'It is not your turn to sign this envelope.')
  return issueSigningToken(deps, deps.db, { envelopeId: env.id, recipientId: mine.id, expiresAt: env.expiresAt! })
}
