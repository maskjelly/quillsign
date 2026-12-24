import { newId, type JsonValue, type SendProblem } from '@quillsign/core'
import { and, eq, exists, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { invalidState } from '../../platform/errors'
import { recordEvent, runInTx, userActor, SYSTEM_ACTOR, NO_REQUEST, type RequestMeta } from '../audit/service'
import { deleteFiles } from '../files/service'
import { assertNotOnLegalHold } from '../retention/service'
import { notifyExpired, notifyVoided } from '../notifications/notify'
import { sendBlocked, sendersEmailVerified } from './eligibility'
import { getEnvelopeRow, loadAggregate, type EnvelopeRow } from './load'
import { assertCanSend, entitlementsFor } from '../entitlements/index'
import type { createEnvelopeRequestSchema, sendEnvelopeRequestSchema, updateEnvelopeRequestSchema } from '@quillsign/core/api/schemas'
import { inviteCurrentStep, runAfterCommit, type AfterCommit } from './routing'
import { expiresAtFor, validateForSend } from '@quillsign/core/envelope'
import { documents, envelopes, recipients } from './schema'
import { envelopeCompletions } from '../completion/schema'

// Envelope lifecycle (docs/ARCHITECTURE.md §4.1): create, edit (draft only), delete (draft only), send, void,
// expire. Every state change appends its audit event in the same transaction; mail goes out after commit.

/** Free plan: at most 100 pages across an envelope's documents (decision product:limits). */
const FREE_MAX_TOTAL_PAGES = 100

export function assertDraft(env: EnvelopeRow): void {
  if (env.status !== 'draft') throw invalidState('Only draft envelopes can be changed.')
}

/**
 * SQL: the envelope (outer `envelopes` row) still has a signer who has not signed. Expiry and void require it:
 * once every signer signed on time the envelope is owed completion, even while the PDF renders or waits for a
 * retry, so neither may take it to a terminal state in that window (task #65).
 */
export function signerStillToSign(db: Db | Tx): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(recipients)
      .where(and(eq(recipients.envelopeId, envelopes.id), eq(recipients.role, 'signer'), sql`${recipients.status} <> 'signed'`)),
  )
}

/** SQL: completion of the envelope stopped for good because a document cannot be rendered (#117); no attempt runs. */
function completionUnrenderable(db: Db | Tx): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(envelopeCompletions)
      .where(and(eq(envelopeCompletions.envelopeId, envelopes.id), eq(envelopeCompletions.failure, 'unrenderable'), isNull(envelopeCompletions.leaseId))),
  )
}

export function envelopeUrl(deps: Pick<Deps, 'config'>, envelopeId: string): string {
  return `${deps.config.appUrl}/envelopes/${envelopeId}`
}

export async function touch(deps: Pick<Deps, 'clock'>, tx: Tx, envelopeId: string): Promise<void> {
  await tx.update(envelopes).set({ updatedAt: deps.clock() }).where(eq(envelopes.id, envelopeId))
}

export async function createEnvelope(
  deps: Deps,
  auth: AuthContext,
  meta: RequestMeta,
  input: z.output<typeof createEnvelopeRequestSchema>,
  /** Extra envelope.created audit data, e.g. { templateId, templateTitle } when created from a template (task #23). */
  auditData: Record<string, JsonValue> = {},
): Promise<string> {
  const now = deps.clock()
  const id = newId('env')
  await runInTx(deps.db, async (tx) => {
    await tx.insert(envelopes).values({
      id,
      workspaceId: auth.workspaceId,
      createdBy: auth.userId,
      title: input.title,
      subject: input.subject ?? null,
      message: input.message ?? null,
      status: 'draft',
      expiryDays: input.expiryDays ?? deps.config.envelopeDefaultExpiryDays,
      createdAt: now,
      updatedAt: now,
    })
    await recordEvent(deps, tx, { envelopeId: id, type: 'envelope.created', actor: userActor(auth), meta, data: { ...auditData, title: input.title } })
  })
  return id
}

export async function updateEnvelope(deps: Deps, env: EnvelopeRow, input: z.output<typeof updateEnvelopeRequestSchema>): Promise<void> {
  assertDraft(env)
  const patch: Partial<typeof envelopes.$inferInsert> = { updatedAt: deps.clock() }
  if (input.title !== undefined) patch.title = input.title
  if (input.subject !== undefined) patch.subject = input.subject
  if (input.message !== undefined) patch.message = input.message
  if (input.expiryDays !== undefined) patch.expiryDays = input.expiryDays
  const updated = await deps.db
    .update(envelopes)
    .set(patch)
    .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'draft')))
    .returning({ id: envelopes.id })
  if (updated.length === 0) throw invalidState('Only draft envelopes can be changed.')
}

/** Hard delete of a draft and everything under it (blobs included). Audit events stay (append-only). */
export async function deleteEnvelope(deps: Deps, env: EnvelopeRow): Promise<void> {
  assertDraft(env)
  const fileIds = await runInTx(deps.db, (tx) => deleteDraftInTx(deps, tx, env.id))
  // Documents, recipients and fields go with the envelope row by ON DELETE CASCADE (foreign_keys is on for every
  // connection, #102); their stored files (rows and blobs) go here, after commit.
  await deleteFiles(deps, deps.db, fileIds)
}

/**
 * The draft deletion itself, inside the caller's transaction (account deletion runs it in its final transaction,
 * task #217). Returns the stored files the caller must delete AFTER commit (deleteFiles).
 */
export async function deleteDraftInTx(deps: Deps, tx: Tx, envelopeId: string): Promise<string[]> {
  await assertNotOnLegalHold(deps, envelopeId, tx) // 409 legal_hold (ee legal hold, task #100)
  const docs = await tx.select({ fileId: documents.fileId }).from(documents).where(eq(documents.envelopeId, envelopeId))
  const gone = await tx
    .delete(envelopes)
    .where(and(eq(envelopes.id, envelopeId), eq(envelopes.status, 'draft')))
    .returning({ id: envelopes.id })
  if (gone.length === 0) throw invalidState('Only draft envelopes can be deleted.')
  return docs.map((d) => d.fileId)
}

export async function sendEnvelope(
  deps: Deps,
  auth: AuthContext,
  meta: RequestMeta,
  env: EnvelopeRow,
  input: z.output<typeof sendEnvelopeRequestSchema>,
): Promise<void> {
  assertDraft(env)
  const ent = await entitlementsFor(deps, env.workspaceId)
  const tasks = await runInTx(deps.db, async (tx) => {
    const agg = await loadAggregate(tx, env.id)
    const current = agg.envelope
    if (current.status !== 'draft') throw invalidState('This envelope was already sent.')

    const problems: SendProblem[] = validateForSend({
      documents: agg.documents,
      recipients: agg.recipients,
      fields: agg.fields,
      limits: { maxPages: ent.plan === 'free' ? FREE_MAX_TOTAL_PAGES : null },
      // Security #95 / #123: cloud mode needs a verified email for the acting user (session or API-key owner),
      // not just the draft's creator (whose name the invitations carry): else 422 send_blocked email_not_verified.
      emailVerified: await sendersEmailVerified(deps, tx, [agg.sender.id, auth.userId]),
    })
    if (problems.length) throw sendBlocked(problems)
    // Plan quota (envelopes_per_month, signers_per_envelope) -> 402 quota_exceeded; the envelope stays a draft.
    await assertCanSend(deps, current.workspaceId, { signerCount: agg.recipients.filter((r) => r.role === 'signer').length })

    const now = deps.clock()
    const expiresAt = expiresAtFor(now, current.expiryDays)
    const patch = {
      status: 'sent' as const,
      sentAt: now,
      expiresAt,
      updatedAt: now,
      ...(input.subject !== undefined ? { subject: input.subject } : {}),
      ...(input.message !== undefined ? { message: input.message } : {}),
    }
    const sent = await tx
      .update(envelopes)
      .set(patch)
      .where(and(eq(envelopes.id, current.id), eq(envelopes.status, 'draft')))
      .returning()
    const envelope = sent[0]
    if (!envelope) throw invalidState('This envelope was already sent.')

    const actor = userActor(auth)
    await recordEvent(deps, tx, {
      envelopeId: envelope.id,
      type: 'envelope.sent',
      actor,
      meta,
      data: {
        documents: agg.documents.map((d) => ({ id: d.id, filename: d.filename, sha256: d.sha256, pageCount: d.pageCount })),
        recipients: agg.recipients.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role, routingOrder: r.routingOrder })),
        expiresAt: expiresAt.toISOString(),
      },
    })
    return inviteCurrentStep(deps, tx, { envelope, sender: agg.sender, recipientsNow: agg.recipients, actor, meta, variant: 'invite' })
  })
  await runAfterCommit(tasks)
}

export async function voidEnvelope(deps: Deps, auth: AuthContext, meta: RequestMeta, env: EnvelopeRow, reason: string): Promise<void> {
  if (env.status !== 'sent') throw invalidState('Only envelopes that are out for signature can be voided.')
  const tasks = await runInTx(deps.db, async (tx) => {
    const done = await voidEnvelopeInTx(deps, tx, auth, meta, env.id, reason)
    if (done) return done
    const current = await getEnvelopeRow(tx, env.id)
    if (current.status === 'sent') throw invalidState('Everyone has already signed; this envelope is being completed and can no longer be voided.')
    throw invalidState('Only envelopes that are out for signature can be voided.')
  })
  await runAfterCommit(tasks)
}

/**
 * The void itself, inside the caller's transaction (account deletion runs it in its final transaction, task #217).
 * Returns the signer notifications to run AFTER commit, or null (nothing written) when the envelope can no longer
 * be voided: it is not out for signature, or every signer signed and it is owed completion.
 */
export async function voidEnvelopeInTx(
  deps: Deps,
  tx: Tx,
  auth: AuthContext,
  meta: RequestMeta,
  envelopeId: string,
  reason: string,
): Promise<AfterCommit[] | null> {
  const now = deps.clock()
  const [envelope] = await tx
    .update(envelopes)
    .set({ status: 'voided', voidedAt: now, voidReason: reason, updatedAt: now })
    // Fully signed envelopes are owed completion (#65) and cannot be voided, unless completion stopped for good
    // because a document cannot be rendered (#117): then voiding and resending is the sender's way out.
    .where(and(eq(envelopes.id, envelopeId), eq(envelopes.status, 'sent'), or(signerStillToSign(tx), completionUnrenderable(tx))))
    .returning()
  if (!envelope) return null
  await recordEvent(deps, tx, { envelopeId, type: 'envelope.voided', actor: userActor(auth), meta, data: { reason } })
  const agg = await loadAggregate(tx, envelope)
  const invited = agg.recipients.filter((r) => r.role === 'signer' && (r.status === 'sent' || r.status === 'viewed' || r.status === 'signed'))
  const branding = await deps.hooks.branding(envelope.workspaceId).catch(() => null)
  return invited.map<AfterCommit>((r) => async () => {
    await notifyVoided(deps, { envelope, to: { name: r.name, email: r.email, recipientId: r.id }, sender: agg.sender, reason, branding })
  })
}

/**
 * Lazy + sweep expiry (§4.1): a `sent` envelope past expires_at with a signer still to sign (never one whose
 * signers all signed in time: it is owed completion, #65) becomes `expired`, audits envelope.expired
 * and mails the sender. Returns the current row (expired or unchanged). Safe to call concurrently.
 */
export async function expireIfDue(deps: Deps, env: EnvelopeRow): Promise<EnvelopeRow> {
  const now = deps.clock()
  if (env.status !== 'sent' || !env.expiresAt || env.expiresAt.getTime() > now.getTime()) return env
  const result = await runInTx(deps.db, async (tx) => {
    const [expired] = await tx
      .update(envelopes)
      .set({ status: 'expired', expiredAt: now, updatedAt: now })
      .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'sent'), signerStillToSign(tx)))
      .returning()
    if (!expired) return null
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'envelope.expired',
      actor: SYSTEM_ACTOR,
      meta: NO_REQUEST,
      data: { expiresAt: env.expiresAt!.toISOString() },
    })
    return expired
  })
  if (!result) return getEnvelopeRow(deps.db, env.id)
  const agg = await loadAggregate(deps.db, result)
  if (agg.sender.email && !agg.sender.closed) {
    await notifyExpired(deps, {
      envelope: result,
      to: { name: agg.sender.name, email: agg.sender.email, userId: agg.sender.id },
      envelopeUrl: envelopeUrl(deps, result.id),
      branding: await deps.hooks.branding(result.workspaceId).catch(() => null),
    })
  }
  return result
}

/** Job: expire every overdue `sent` envelope (every 5 minutes). */
export async function expireDueEnvelopes(deps: Deps): Promise<number> {
  const due = await deps.db
    .select()
    .from(envelopes)
    .where(and(eq(envelopes.status, 'sent'), lte(envelopes.expiresAt, deps.clock()), signerStillToSign(deps.db)))
    .limit(200)
  for (const env of due) await expireIfDue(deps, env)
  return due.length
}
