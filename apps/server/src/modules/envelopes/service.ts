import { newId, type JsonValue, type SendProblem } from '@quillsign/core'
import { and, eq, lte } from 'drizzle-orm'
import type { z } from 'zod'
import type { AuthContext, Deps } from '../../platform/context'
import type { Tx } from '../../platform/db'
import { AppError, invalidState } from '../../platform/errors'
import { recordEvent, runInTx, userActor, SYSTEM_ACTOR, NO_REQUEST, type RequestMeta } from '../audit/service'
import { deleteFiles } from '../files/service'
import { notifyExpired, notifyVoided } from '../notifications/notify'
import { getEnvelopeRow, loadAggregate, type EnvelopeRow } from './load'
import { assertCanSend, entitlementsFor } from '../entitlements/index'
import type { createEnvelopeRequestSchema, sendEnvelopeRequestSchema, updateEnvelopeRequestSchema } from '@quillsign/core/api/schemas'
import { inviteCurrentStep, runAfterCommit, type AfterCommit } from './routing'
import { expiresAtFor, validateForSend } from '@quillsign/core/envelope'
import { documents, envelopes, fields, recipients } from './schema'

// Envelope lifecycle (docs/ARCHITECTURE.md §4.1): create, edit (draft only), delete (draft only), send, void,
// expire. Every state change appends its audit event in the same transaction; mail goes out after commit.

/** Free plan: at most 100 pages across an envelope's documents (decision product:limits). */
const FREE_MAX_TOTAL_PAGES = 100

export function assertDraft(env: EnvelopeRow): void {
  if (env.status !== 'draft') throw invalidState('Only draft envelopes can be changed.')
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
  const fileIds = await runInTx(deps.db, async (tx) => {
    const docs = await tx.select({ fileId: documents.fileId }).from(documents).where(eq(documents.envelopeId, env.id))
    const gone = await tx
      .delete(envelopes)
      .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'draft')))
      .returning({ id: envelopes.id })
    if (gone.length === 0) throw invalidState('Only draft envelopes can be deleted.')
    return docs.map((d) => d.fileId)
  })
  // Children are removed by ON DELETE CASCADE; delete them explicitly too in case a connection lacks foreign_keys.
  await deps.db.delete(fields).where(eq(fields.envelopeId, env.id))
  await deps.db.delete(recipients).where(eq(recipients.envelopeId, env.id))
  await deps.db.delete(documents).where(eq(documents.envelopeId, env.id))
  await deleteFiles(deps, deps.db, fileIds)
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
      emailVerified: deps.config.mode === 'cloud' ? agg.sender.emailVerified : undefined,
    })
    if (problems.length) throw new AppError('send_blocked', 'This envelope is not ready to send yet.', problems)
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
    const now = deps.clock()
    const [envelope] = await tx
      .update(envelopes)
      .set({ status: 'voided', voidedAt: now, voidReason: reason, updatedAt: now })
      .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'sent')))
      .returning()
    if (!envelope) throw invalidState('Only envelopes that are out for signature can be voided.')
    await recordEvent(deps, tx, { envelopeId: env.id, type: 'envelope.voided', actor: userActor(auth), meta, data: { reason } })
    const agg = await loadAggregate(tx, envelope)
    const invited = agg.recipients.filter((r) => r.role === 'signer' && (r.status === 'sent' || r.status === 'viewed' || r.status === 'signed'))
    const branding = await deps.hooks.branding(envelope.workspaceId).catch(() => null)
    return invited.map<AfterCommit>((r) => async () => {
      await notifyVoided(deps, { envelope, to: { name: r.name, email: r.email, recipientId: r.id }, sender: agg.sender, reason, branding })
    })
  })
  await runAfterCommit(tasks)
}

/**
 * Lazy + sweep expiry (§4.1): a `sent` envelope past expires_at becomes `expired`, audits envelope.expired
 * and mails the sender. Returns the current row (expired or unchanged). Safe to call concurrently.
 */
export async function expireIfDue(deps: Deps, env: EnvelopeRow): Promise<EnvelopeRow> {
  const now = deps.clock()
  if (env.status !== 'sent' || !env.expiresAt || env.expiresAt.getTime() > now.getTime()) return env
  const result = await runInTx(deps.db, async (tx) => {
    const [expired] = await tx
      .update(envelopes)
      .set({ status: 'expired', expiredAt: now, updatedAt: now })
      .where(and(eq(envelopes.id, env.id), eq(envelopes.status, 'sent')))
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
  if (agg.sender.email) {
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
    .where(and(eq(envelopes.status, 'sent'), lte(envelopes.expiresAt, deps.clock())))
    .limit(200)
  for (const env of due) await expireIfDue(deps, env)
  return due.length
}
