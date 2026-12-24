import { newId, type FieldKind, type MarkMethod } from '@quillsign/core'
import type { submitSigningRequestSchema } from '@quillsign/core/api/schemas'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { afterRecipientSigned, formatDateSigned, signerTurn } from '@quillsign/core/envelope'
import { decodePngDataUrl, pngSize } from '@quillsign/core/png'
import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { Deps } from '../../platform/context'
import { verifyPassword } from '../../platform/crypto'
import { AppError, invalidState, validationFailed } from '../../platform/errors'
import { storageKeys } from '../../platform/storage/index'
import { recipientActor, recordEvent, runInTx, type RequestMeta } from '../audit/service'
import { completeEnvelope } from '../completion/service'
import { loadAggregate, loadRecipients, type RecipientRow } from '../envelopes/load'
import { ACCESS_CODE_MAX_FAILURES } from '../envelopes/serialize'
import { inviteCurrentStep, runAfterCommit, type AfterCommit } from '../envelopes/routing'
import { envelopeUrl } from '../envelopes/service'
import { envelopes, fields, recipients } from '../envelopes/schema'
import { deleteFiles, storeFile, type StoredFile } from '../files/service'
import { notifyDeclined } from '../notifications/notify'
import type { SignerContext } from './resolve'
import { consents, signatures } from './schema'
import { consentFor } from './view'

// Signer actions (docs/ARCHITECTURE.md §4.2, §5, §10.5): viewed, access code, consent, submit, decline.
// Each state change and its audit event share one transaction; mail goes out after commit.

function assertTurn(deps: Deps, ctx: SignerContext): void {
  const turn = signerTurn({
    envelopeStatus: ctx.envelope.status,
    expiresAt: ctx.envelope.expiresAt,
    now: deps.clock(),
    recipient: ctx.recipient,
    recipients: ctx.recipients,
  })
  if (!turn.ok) throw new AppError(turn.code, turn.message)
}

/** First successful view by an invited signer whose access code (if any) is passed: sent -> viewed. */
export async function markViewed(deps: Deps, ctx: SignerContext, meta: RequestMeta): Promise<void> {
  const r = ctx.recipient
  if (ctx.scope !== 'sign' || !ctx.unlocked || r.status !== 'sent' || r.role !== 'signer') return
  await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const changed = await tx
      .update(recipients)
      .set({ status: 'viewed', viewedAt: now, updatedAt: now })
      .where(and(eq(recipients.id, r.id), eq(recipients.status, 'sent')))
      .returning({ id: recipients.id })
    if (changed.length === 0) return
    await recordEvent(deps, tx, { envelopeId: ctx.envelope.id, type: 'recipient.viewed', actor: recipientActor(r), meta, data: { recipientId: r.id } })
  })
  r.status = 'viewed'
  r.viewedAt = deps.clock()
}

export type AccessCodeOutcome = { ok: true } | { ok: false; attemptsLeft: number }

export async function checkAccessCode(deps: Deps, ctx: SignerContext, meta: RequestMeta, code: string): Promise<AccessCodeOutcome> {
  const r = ctx.recipient
  if (!r.accessCodeHash) return { ok: true }
  if (r.accessCodeFailures >= ACCESS_CODE_MAX_FAILURES) {
    throw new AppError('access_code_locked', 'Too many wrong access codes. Ask the sender to unlock this link.')
  }
  const ok = await verifyPassword(code.trim(), r.accessCodeHash)
  return runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    if (ok) {
      await tx.update(recipients).set({ accessCodeFailures: 0, updatedAt: now }).where(eq(recipients.id, r.id))
      await recordEvent(deps, tx, { envelopeId: ctx.envelope.id, type: 'recipient.access_code_passed', actor: recipientActor(r), meta, data: { recipientId: r.id } })
      r.accessCodeFailures = 0
      return { ok: true } as const
    }
    const [row] = await tx
      .select({ failures: recipients.accessCodeFailures })
      .from(recipients)
      .where(eq(recipients.id, r.id))
      .limit(1)
    const failures = (row?.failures ?? r.accessCodeFailures) + 1
    await tx.update(recipients).set({ accessCodeFailures: failures, updatedAt: now }).where(eq(recipients.id, r.id))
    await recordEvent(deps, tx, {
      envelopeId: ctx.envelope.id,
      type: 'recipient.access_code_failed',
      actor: recipientActor(r),
      meta,
      data: { recipientId: r.id, failures, locked: failures >= ACCESS_CODE_MAX_FAILURES },
    })
    r.accessCodeFailures = failures
    return { ok: false, attemptsLeft: Math.max(0, ACCESS_CODE_MAX_FAILURES - failures) } as const
  })
}

export async function giveConsent(deps: Deps, ctx: SignerContext, meta: RequestMeta, disclosureVersion: string): Promise<void> {
  assertTurn(deps, ctx)
  if (disclosureVersion !== CONSENT_DISCLOSURE.version) {
    throw validationFailed([{ path: 'disclosureVersion', message: 'This disclosure version is out of date. Reload the page and review it again.' }])
  }
  if (await consentFor(deps.db, ctx.recipient.id)) return // once per recipient per envelope
  await markViewed(deps, ctx, meta)
  await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    await tx.insert(consents).values({
      id: newId('cns'),
      recipientId: ctx.recipient.id,
      envelopeId: ctx.envelope.id,
      disclosureVersion: CONSENT_DISCLOSURE.version,
      disclosureSha256: CONSENT_DISCLOSURE.sha256,
      ip: meta.ip,
      userAgent: meta.userAgent,
      createdAt: now,
    })
    await recordEvent(deps, tx, {
      envelopeId: ctx.envelope.id,
      type: 'recipient.consented',
      actor: recipientActor(ctx.recipient),
      meta,
      data: { recipientId: ctx.recipient.id, disclosureVersion: CONSENT_DISCLOSURE.version, disclosureSha256: CONSENT_DISCLOSURE.sha256 },
    })
  })
}

type SubmitInput = z.output<typeof submitSigningRequestSchema>

interface PreparedMark { kind: 'signature' | 'initials'; method: MarkMethod; png: Uint8Array; width: number; height: number }

function prepareMark(kind: 'signature' | 'initials', mark: SubmitInput['signature']): PreparedMark | null {
  if (!mark) return null
  let png: Uint8Array
  let size: { width: number; height: number }
  try {
    png = decodePngDataUrl(mark.imagePng)
    size = pngSize(png)
  } catch {
    throw validationFailed([{ path: `${kind}.imagePng`, message: 'The adopted mark must be a PNG image.' }])
  }
  return { kind, method: mark.method, png, ...size }
}

/** Compute the stored value of each of the signer's own fields; 422 for missing required values. */
function resolveValues(
  own: { id: string; kind: FieldKind; required: boolean }[],
  input: SubmitInput,
  r: RecipientRow,
  now: Date,
): Map<string, string | null> {
  const given = new Map(input.values.map((v) => [v.fieldId, v.value]))
  const ownIds = new Set(own.map((f) => f.id))
  const issues: { path: string; message: string }[] = []
  for (const [i, v] of input.values.entries()) {
    if (!ownIds.has(v.fieldId)) issues.push({ path: `values.${i}.fieldId`, message: 'This field is not yours to fill in.' })
  }
  const out = new Map<string, string | null>()
  for (const f of own) {
    const raw = given.get(f.id)
    let value: string | null
    switch (f.kind) {
      case 'signature':
      case 'initials':
        value = null // the adopted mark is linked instead
        break
      case 'email':
        value = r.email
        break
      case 'date_signed':
        value = formatDateSigned(now, input.timeZone)
        break
      case 'name':
        value = (raw ?? r.name).trim() || null
        break
      case 'checkbox':
        if (raw !== undefined && raw !== 'true' && raw !== 'false') issues.push({ path: `fields.${f.id}`, message: "A checkbox value is 'true' or 'false'." })
        value = raw === 'true' ? 'true' : 'false'
        if (f.required && value !== 'true') issues.push({ path: `fields.${f.id}`, message: 'This box must be checked.' })
        break
      default:
        value = raw?.trim() || null
    }
    if (f.required && value === null && f.kind !== 'signature' && f.kind !== 'initials') {
      issues.push({ path: `fields.${f.id}`, message: 'This field is required.' })
    }
    out.set(f.id, value)
  }
  if (issues.length) throw validationFailed(issues, 'Some fields are missing or not valid.')
  return out
}

export async function submitSigning(deps: Deps, ctx: SignerContext, meta: RequestMeta, input: SubmitInput): Promise<void> {
  assertTurn(deps, ctx)
  const r = ctx.recipient
  if (!(await consentFor(deps.db, r.id))) throw invalidState('Consent required: agree to use electronic records and signatures first.')

  const agg = await loadAggregate(deps.db, ctx.envelope)
  const own = agg.fields.filter((f) => f.recipientId === r.id)
  const values = resolveValues(own, input, r, deps.clock())
  const marks = [prepareMark('signature', input.signature), prepareMark('initials', input.initials)].filter((m): m is PreparedMark => m !== null)
  const missing: { path: string; message: string }[] = []
  for (const kind of ['signature', 'initials'] as const) {
    if (own.some((f) => f.kind === kind) && !marks.some((m) => m.kind === kind)) missing.push({ path: kind, message: `Adopt your ${kind} first.` })
  }
  if (missing.length) throw validationFailed(missing, 'Adopt your signature before finishing.')

  // Store the mark images before the transaction; remove them again if it fails.
  const stored: { mark: PreparedMark; id: string; file: StoredFile }[] = []
  for (const mark of marks) {
    if (!own.some((f) => f.kind === mark.kind)) continue // adopted but not needed: ignore
    const id = newId('sig')
    const file = await storeFile(deps, deps.db, {
      workspaceId: ctx.envelope.workspaceId,
      storageKey: storageKeys.signature(ctx.envelope.id, id),
      bytes: mark.png,
      contentType: 'image/png',
    })
    stored.push({ mark, id, file })
  }

  let complete = false
  let tasks: AfterCommit[] = []
  try {
    const result = await runInTx(deps.db, async (tx) => {
      const now = deps.clock()
      const signed = await tx
        .update(recipients)
        .set({ status: 'signed', signedAt: now, signIp: meta.ip, signUserAgent: meta.userAgent, updatedAt: now })
        .where(and(eq(recipients.id, r.id), inArray(recipients.status, ['sent', 'viewed'])))
        .returning({ id: recipients.id })
      if (signed.length === 0) throw invalidState('You have already finished this document.')

      const sigIdByKind = new Map<string, string>()
      for (const s of stored) {
        await tx.insert(signatures).values({
          id: s.id,
          envelopeId: ctx.envelope.id,
          recipientId: r.id,
          kind: s.mark.kind,
          method: s.mark.method,
          fileId: s.file.id,
          sha256: s.file.sha256,
          width: s.mark.width,
          height: s.mark.height,
          createdAt: now,
        })
        sigIdByKind.set(s.mark.kind, s.id)
      }
      for (const f of own) {
        await tx
          .update(fields)
          .set({ value: values.get(f.id) ?? null, signatureId: sigIdByKind.get(f.kind) ?? null, filledAt: now })
          .where(eq(fields.id, f.id))
      }
      await recordEvent(deps, tx, {
        envelopeId: ctx.envelope.id,
        type: 'recipient.signed',
        actor: recipientActor(r),
        meta,
        data: {
          recipientId: r.id,
          fieldCount: own.length,
          marks: stored.map((s) => ({ kind: s.mark.kind, method: s.mark.method, sha256: s.file.sha256 })),
          timeZone: input.timeZone ?? 'UTC',
        },
      })
      await tx.update(envelopes).set({ updatedAt: now }).where(eq(envelopes.id, ctx.envelope.id))

      const fresh = await loadRecipients(tx, ctx.envelope.id)
      const next = afterRecipientSigned(fresh, r.id)
      if (next.complete) return { complete: true, tasks: [] as AfterCommit[] }
      const invites = await inviteCurrentStep(deps, tx, {
        envelope: ctx.envelope,
        sender: agg.sender,
        recipientsNow: fresh,
        actor: recipientActor(r),
        meta,
        variant: 'your_turn',
      })
      return { complete: false, tasks: invites }
    })
    complete = result.complete
    tasks = result.tasks
  } catch (err) {
    await deleteFiles(deps, deps.db, stored.map((s) => s.file.id))
    throw err
  }
  await runAfterCommit(tasks)
  if (complete) {
    // In-process completion; the retry job picks it up if this fails (§6.5).
    await completeEnvelope(deps, ctx.envelope.id).catch((err) => deps.log.error('completion failed; will retry', { envelopeId: ctx.envelope.id, err }))
  }
}

export async function declineSigning(deps: Deps, ctx: SignerContext, meta: RequestMeta, reason: string): Promise<void> {
  assertTurn(deps, ctx)
  const r = ctx.recipient
  const tasks = await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const changed = await tx
      .update(recipients)
      .set({ status: 'declined', declinedAt: now, declineReason: reason, signIp: meta.ip, signUserAgent: meta.userAgent, updatedAt: now })
      .where(and(eq(recipients.id, r.id), inArray(recipients.status, ['sent', 'viewed'])))
      .returning({ id: recipients.id })
    if (changed.length === 0) throw invalidState('You have already finished this document.')
    const [envelope] = await tx
      .update(envelopes)
      .set({ status: 'declined', declinedAt: now, updatedAt: now })
      .where(and(eq(envelopes.id, ctx.envelope.id), eq(envelopes.status, 'sent')))
      .returning()
    if (!envelope) throw invalidState('This document can no longer be declined.')
    await recordEvent(deps, tx, { envelopeId: envelope.id, type: 'recipient.declined', actor: recipientActor(r), meta, data: { recipientId: r.id, reason } })

    const agg = await loadAggregate(tx, envelope)
    const branding = await deps.hooks.branding(envelope.workspaceId).catch(() => null)
    const decliner = { name: r.name, email: r.email }
    const out: AfterCommit[] = []
    if (agg.sender.email) {
      out.push(async () => {
        await notifyDeclined(deps, {
          envelope,
          to: { name: agg.sender.name, email: agg.sender.email, userId: agg.sender.id },
          decliner,
          reason,
          envelopeUrl: envelopeUrl(deps, envelope.id),
          branding,
        })
      })
    }
    for (const o of agg.recipients) {
      if (o.id === r.id || o.role !== 'signer' || !['sent', 'viewed', 'signed'].includes(o.status)) continue
      if (o.email === agg.sender.email) continue // the sender already gets the sender mail
      out.push(async () => {
        await notifyDeclined(deps, { envelope, to: { name: o.name, email: o.email, recipientId: o.id }, decliner, reason, envelopeUrl: null, branding })
      })
    }
    return out
  })
  await runAfterCommit(tasks)
}

