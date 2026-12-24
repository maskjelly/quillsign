import { newId, type FieldKind, type MarkMethod } from '@quillsign/core'
import type { submitSigningRequestSchema } from '@quillsign/core/api/schemas'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { afterRecipientSigned, formatDateSigned, signerTurn } from '@quillsign/core/envelope'
import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Deps } from '../../platform/context'
import { verifyPassword } from '../../platform/crypto'
import type { Tx } from '../../platform/db'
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
import { lockSignerAuthority } from './guard'
import { decodeMark, UnreadableMarkError } from './marks'
import { createSignerSession, type SignerContext } from './resolve'
import { consents, signatures, signingTokens } from './schema'
import { consentFor } from './view'

// Signer actions (docs/ARCHITECTURE.md §4.2, §5, §10.5): viewed, access code, consent, submit, decline.
// Each state change and its audit event share one transaction; mail goes out after commit.
// The checks before a transaction are fast-fail only: every write re-validates its authority inside its
// transaction (lockSignerAuthority, conditional updates), because the request snapshot can go stale.

const CONSENT_REQUIRED = 'Consent required: agree to use electronic records and signatures first.'

/**
 * How the signer reached this link, when it was not the emailed one: 'embedded' (ee embedded session, the sender's
 * app authenticated the signer) or 'account_session' (dashboard "Sign now" by a signed-in, verified account, #153).
 * Read back by completion authenticationOf() for the certificate.
 */
function linkAuth(ctx: SignerContext): { authentication: 'embedded' | 'account_session'; signingTokenId: string } | Record<string, never> {
  if (ctx.embedded) return { authentication: 'embedded', signingTokenId: ctx.tokenId }
  if (ctx.viaAccount) return { authentication: 'account_session', signingTokenId: ctx.tokenId }
  return {}
}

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
    await recordEvent(deps, tx, { envelopeId: ctx.envelope.id, type: 'recipient.viewed', actor: recipientActor(r), meta, data: { recipientId: r.id, ...linkAuth(ctx) } })
  })
  r.status = 'viewed'
  r.viewedAt = deps.clock()
}

/** `session` is the raw qs_signer value of a session created in the same transaction (set it as the cookie). */
export type AccessCodeOutcome = { ok: true; session: string | null } | { ok: false; attemptsLeft: number }

const accessCodeLocked = () => new AppError('access_code_locked', 'Too many wrong access codes. Ask the sender to unlock this link.')

/**
 * Check an access code (task #91). The hash is verified outside the transaction (it is slow); the attempt is
 * then consumed atomically against the same credential revision: the conditional update only matches while
 * the code hash is the one we verified and the recipient is not locked. A pass creates the signer session in
 * that same transaction, so a concurrent lockout or code replacement can never leave a fresh session behind.
 */
export async function checkAccessCode(deps: Deps, ctx: SignerContext, meta: RequestMeta, code: string): Promise<AccessCodeOutcome> {
  const r = ctx.recipient
  const verifiedHash = r.accessCodeHash
  if (!verifiedHash) return { ok: true, session: null }
  if (r.accessCodeFailures >= ACCESS_CODE_MAX_FAILURES) throw accessCodeLocked()
  const ok = await verifyPassword(code.trim(), verifiedHash)
  return runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const [token] = await tx.select({ revokedAt: signingTokens.revokedAt }).from(signingTokens).where(eq(signingTokens.id, ctx.tokenId)).limit(1)
    if (!token || token.revokedAt) throw new AppError('token_invalid', 'This signing link was replaced. Use the newest link from your email.')
    const sameCredential = and(
      eq(recipients.id, r.id),
      eq(recipients.accessCodeHash, verifiedHash),
      lt(recipients.accessCodeFailures, ACCESS_CODE_MAX_FAILURES),
    )
    const [row] = await tx
      .update(recipients)
      .set({ accessCodeFailures: ok ? 0 : sql`${recipients.accessCodeFailures} + 1`, updatedAt: now })
      .where(sameCredential)
      .returning({ failures: recipients.accessCodeFailures })
    if (!row) throw await staleCredential(tx, r.id, verifiedHash)

    r.accessCodeFailures = row.failures
    if (ok) {
      const session = await createSignerSession(deps, tx, r.id)
      await recordEvent(deps, tx, { envelopeId: ctx.envelope.id, type: 'recipient.access_code_passed', actor: recipientActor(r), meta, data: { recipientId: r.id } })
      return { ok: true, session } as const
    }
    const locked = row.failures >= ACCESS_CODE_MAX_FAILURES
    await recordEvent(deps, tx, {
      envelopeId: ctx.envelope.id,
      type: 'recipient.access_code_failed',
      actor: recipientActor(r),
      meta,
      data: { recipientId: r.id, failures: row.failures, locked },
    })
    return { ok: false, attemptsLeft: Math.max(0, ACCESS_CODE_MAX_FAILURES - row.failures) } as const
  })
}

/** Why the credential-bound update matched nothing: locked meanwhile, or the code was replaced. */
async function staleCredential(tx: Tx, recipientId: string, verifiedHash: string): Promise<AppError> {
  const [fresh] = await tx
    .select({ hash: recipients.accessCodeHash, failures: recipients.accessCodeFailures })
    .from(recipients)
    .where(eq(recipients.id, recipientId))
    .limit(1)
  if (!fresh) return new AppError('token_invalid', 'This signing link is not valid. Ask the sender for a new one.')
  if (fresh.hash === verifiedHash) return accessCodeLocked()
  return new AppError('access_code_required', 'The access code was changed. Enter the new code from the sender.', {
    attemptsLeft: Math.max(0, ACCESS_CODE_MAX_FAILURES - fresh.failures),
  })
}

/** Record consent once per recipient (task #71): unique recipient_id plus a conditional insert, audited together. */
export async function giveConsent(deps: Deps, ctx: SignerContext, meta: RequestMeta, disclosureVersion: string): Promise<void> {
  assertTurn(deps, ctx)
  if (disclosureVersion !== CONSENT_DISCLOSURE.version) {
    throw validationFailed([{ path: 'disclosureVersion', message: 'This disclosure version is out of date. Reload the page and review it again.' }])
  }
  if (await consentFor(deps.db, ctx.recipient.id)) return // fast path; the insert below is the real guard
  await markViewed(deps, ctx, meta)
  await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const { recipient } = await lockSignerAuthority(tx, ctx, now)
    const inserted = await tx
      .insert(consents)
      .values({
        id: newId('cns'),
        recipientId: recipient.id,
        envelopeId: ctx.envelope.id,
        disclosureVersion: CONSENT_DISCLOSURE.version,
        disclosureSha256: CONSENT_DISCLOSURE.sha256,
        ip: meta.ip,
        userAgent: meta.userAgent,
        createdAt: now,
      })
      .onConflictDoNothing({ target: consents.recipientId })
      .returning({ id: consents.id })
    if (inserted.length === 0) return // a concurrent request recorded it
    await recordEvent(deps, tx, {
      envelopeId: ctx.envelope.id,
      type: 'recipient.consented',
      actor: recipientActor(recipient),
      meta,
      data: { recipientId: recipient.id, disclosureVersion: CONSENT_DISCLOSURE.version, disclosureSha256: CONSENT_DISCLOSURE.sha256, ...linkAuth(ctx) },
    })
  })
}

type SubmitInput = z.output<typeof submitSigningRequestSchema>

interface PreparedMark { kind: 'signature' | 'initials'; method: MarkMethod; png: Uint8Array; width: number; height: number }
interface StagedMark { mark: PreparedMark; id: string; file: StoredFile }

/** Fully decode the adopted marks the signer's fields need (tasks #68/#86); unreadable images are a 422. */
async function prepareMarks(own: { kind: FieldKind }[], input: SubmitInput): Promise<PreparedMark[]> {
  const out: PreparedMark[] = []
  const issues: { path: string; message: string }[] = []
  for (const kind of ['signature', 'initials'] as const) {
    if (!own.some((f) => f.kind === kind)) continue // adopted but not needed: ignore
    const mark = input[kind]
    if (!mark) {
      issues.push({ path: kind, message: `Adopt your ${kind} first.` })
      continue
    }
    try {
      out.push({ kind, method: mark.method, ...(await decodeMark(mark.imagePng)) })
    } catch (err) {
      if (!(err instanceof UnreadableMarkError)) throw err
      issues.push({ path: `${kind}.imagePng`, message: `${err.message} Adopt your ${kind} again.` })
    }
  }
  if (issues.length) throw validationFailed(issues, issues.some((i) => i.path.endsWith('imagePng')) ? 'Your adopted mark could not be read.' : 'Adopt your signature before finishing.')
  return out
}

/** Compute the stored value of each of the signer's own fields; 422 for missing required values. */
function resolveValues(
  own: { id: string; kind: FieldKind; required: boolean }[],
  input: SubmitInput,
  r: RecipientRow,
  signedAt: Date,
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
        value = formatDateSigned(signedAt, input.timeZone) // the recorded signing instant, in the signer's zone (#75)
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

/**
 * Store one mark image and its files row (task #69). storeFile writes the blob before its row; when the row
 * insert fails the blob is removed here (its key is unique to this attempt). On success it joins `staged`.
 */
async function stageMark(deps: Deps, ctx: SignerContext, mark: PreparedMark, staged: StagedMark[]): Promise<void> {
  const id = newId('sig')
  const storageKey = storageKeys.signature(ctx.envelope.id, id)
  try {
    const file = await storeFile(deps, deps.db, { workspaceId: ctx.envelope.workspaceId, storageKey, bytes: mark.png, contentType: 'image/png' })
    staged.push({ mark, id, file })
  } catch (err) {
    await deps.storage.delete(storageKey).catch((e) => deps.log.warn('mark blob cleanup failed', { storageKey, err: e }))
    throw err
  }
}

/** Remove every staged mark (rows and blobs) after a submit that did not commit. Never masks the cause. */
async function discardStaged(deps: Deps, staged: StagedMark[]): Promise<void> {
  if (staged.length === 0) return
  await deleteFiles(deps, deps.db, staged.map((s) => s.file.id)).catch((err) =>
    deps.log.error('staged mark cleanup failed', { fileIds: staged.map((s) => s.file.id), err }),
  )
}

export async function submitSigning(deps: Deps, ctx: SignerContext, meta: RequestMeta, input: SubmitInput): Promise<void> {
  assertTurn(deps, ctx)
  const r = ctx.recipient
  if (!(await consentFor(deps.db, r.id))) throw invalidState(CONSENT_REQUIRED)

  const agg = await loadAggregate(deps.db, ctx.envelope)
  const own = agg.fields.filter((f) => f.recipientId === r.id)
  resolveValues(own, input, r, deps.clock()) // fail fast with 422 before any storage; recomputed at commit
  const marks = await prepareMarks(own, input)

  // Store the mark images, then commit; any failure before the commit removes everything staged.
  const staged: StagedMark[] = []
  let result: { complete: boolean; tasks: AfterCommit[] }
  try {
    for (const mark of marks) await stageMark(deps, ctx, mark, staged)
    result = await runInTx(deps.db, async (tx) => {
      // One instant for signedAt, every date_signed value, the audit event and the certificate (#75).
      const now = deps.clock()
      const { envelope, recipient } = await lockSignerAuthority(tx, ctx, now)
      if (!(await consentFor(tx, recipient.id))) throw invalidState(CONSENT_REQUIRED)
      const values = resolveValues(own, input, recipient, now)

      const signed = await tx
        .update(recipients)
        .set({ status: 'signed', signedAt: now, signIp: meta.ip, signUserAgent: meta.userAgent, updatedAt: now })
        .where(and(eq(recipients.id, recipient.id), inArray(recipients.status, ['sent', 'viewed'])))
        .returning({ id: recipients.id })
      if (signed.length === 0) throw invalidState('You have already finished this document.')

      const sigIdByKind = new Map<string, string>()
      for (const s of staged) {
        await tx.insert(signatures).values({
          id: s.id,
          envelopeId: envelope.id,
          recipientId: recipient.id,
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
        envelopeId: envelope.id,
        type: 'recipient.signed',
        actor: recipientActor(recipient),
        meta,
        data: {
          recipientId: recipient.id,
          fieldCount: own.length,
          marks: staged.map((s) => ({ kind: s.mark.kind, method: s.mark.method, sha256: s.file.sha256 })),
          timeZone: input.timeZone ?? 'UTC',
          ...linkAuth(ctx),
        },
      })
      await tx.update(envelopes).set({ updatedAt: now }).where(eq(envelopes.id, envelope.id))

      const fresh = await loadRecipients(tx, envelope.id)
      const next = afterRecipientSigned(fresh, recipient.id)
      if (next.complete) return { complete: true, tasks: [] as AfterCommit[] }
      const invites = await inviteCurrentStep(deps, tx, {
        envelope,
        sender: agg.sender,
        recipientsNow: fresh,
        actor: recipientActor(recipient),
        meta,
        variant: 'your_turn',
      })
      return { complete: false, tasks: invites }
    })
  } catch (err) {
    await discardStaged(deps, staged)
    throw err
  }
  await runAfterCommit(result.tasks)
  if (result.complete) {
    // In-process completion; the retry job picks it up if this fails (§6.5).
    await completeEnvelope(deps, ctx.envelope.id).catch((err) => deps.log.error('completion failed; will retry', { envelopeId: ctx.envelope.id, err }))
  }
}

export async function declineSigning(deps: Deps, ctx: SignerContext, meta: RequestMeta, reason: string): Promise<void> {
  assertTurn(deps, ctx)
  const tasks = await runInTx(deps.db, async (tx) => {
    const now = deps.clock()
    const { recipient: r } = await lockSignerAuthority(tx, ctx, now)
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
    await recordEvent(deps, tx, { envelopeId: envelope.id, type: 'recipient.declined', actor: recipientActor(r), meta, data: { recipientId: r.id, reason, ...linkAuth(ctx) } })

    const agg = await loadAggregate(tx, envelope)
    const branding = await deps.hooks.branding(envelope.workspaceId).catch(() => null)
    const decliner = { name: r.name, email: r.email }
    const out: AfterCommit[] = []
    if (agg.sender.email && !agg.sender.closed) {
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
