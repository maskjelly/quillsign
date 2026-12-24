import { newId, type SmsRecipientSetting, type SmsVerificationView } from '@quillsign/core'
import {
  AppError,
  recipientActor,
  recipients,
  recordEvent,
  runInTx,
  sha256HexSync,
  validationFailed,
  type Deps,
  type RequestMeta,
  type SignerContext,
} from '@quillsign/server/plugin-api'
import { randomBytes } from 'node:crypto'
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import { SmsDeliveryError, type SmsSender } from './adapter'
import {
  CODE_TTL_MS,
  generateCode,
  hashCode,
  MAX_ATTEMPTS_PER_CODE,
  MAX_FAILED_TOTAL,
  MAX_SENDS_PER_DAY,
  normalizeCode,
  RESEND_COOLDOWN_MS,
  SEND_WINDOW_MS,
  SMS_SESSION_MS,
  verifyCodeHash,
} from './codes'
import { recordUsage, reserveCredit, type SmsCreditConfig } from './credits'
import { maskPhone } from './phone'
import { smsCodes, smsRecipients, smsSessions } from './schema'

// SMS one-time-code verification for signers (task #109). The community signing module calls
// hooks.signerVerification on every signer request; until this browser holds a qs_signer_sms session for
// the recipient's current revision, the signer sees state 'verification_required' and no documents.

export const SMS_COOKIE = 'qs_signer_sms'

export interface SmsRuntime {
  deps: Pick<Deps, 'db' | 'clock' | 'hooks' | 'config' | 'log'>
  sender: SmsSender | null
  credits: SmsCreditConfig
}

type SmsRecipientRow = typeof smsRecipients.$inferSelect
type RecipientRow = typeof recipients.$inferSelect
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export async function getSmsRecipient(rt: SmsRuntime, recipientId: string): Promise<SmsRecipientRow | null> {
  const [row] = await rt.deps.db.select().from(smsRecipients).where(eq(smsRecipients.recipientId, recipientId)).limit(1)
  return row ?? null
}

/** Does this browser hold a valid SMS session for the recipient's current revision? */
export async function hasSmsSession(rt: SmsRuntime, row: SmsRecipientRow, cookie: string | undefined): Promise<boolean> {
  if (!cookie || cookie.length > 128) return false
  const [s] = await rt.deps.db
    .select({ id: smsSessions.id })
    .from(smsSessions)
    .where(
      and(
        eq(smsSessions.id, sha256HexSync(cookie)),
        eq(smsSessions.recipientId, row.recipientId),
        eq(smsSessions.revision, row.revision),
        gt(smsSessions.expiresAt, rt.deps.clock()),
      ),
    )
    .limit(1)
  return !!s
}

async function recentCodes(rt: SmsRuntime, row: SmsRecipientRow) {
  const since = new Date(rt.deps.clock().getTime() - SEND_WINDOW_MS)
  return rt.deps.db
    .select()
    .from(smsCodes)
    .where(and(eq(smsCodes.recipientId, row.recipientId), eq(smsCodes.revision, row.revision), gt(smsCodes.createdAt, since)))
    .orderBy(desc(smsCodes.createdAt))
}

export async function verificationView(rt: SmsRuntime, row: SmsRecipientRow, verified: boolean): Promise<SmsVerificationView> {
  const now = rt.deps.clock().getTime()
  const codes = await recentCodes(rt, row)
  const latest = codes[0]
  const outstanding = latest && !latest.consumedAt && latest.delivery === 'sent' && latest.expiresAt.getTime() > now ? latest : null
  const sendsLeft = Math.max(0, MAX_SENDS_PER_DAY - codes.length)
  let resendAt: number | null = null
  if (sendsLeft === 0) resendAt = codes.at(-1)!.createdAt.getTime() + SEND_WINDOW_MS
  else if (row.lastSentAt && row.lastSentAt.getTime() + RESEND_COOLDOWN_MS > now) resendAt = row.lastSentAt.getTime() + RESEND_COOLDOWN_MS
  return {
    method: 'sms',
    verified,
    phoneMasked: maskPhone(row.phoneE164),
    codeSent: !!outstanding,
    codeExpiresAt: iso(outstanding?.expiresAt),
    resendAvailableAt: resendAt === null ? null : new Date(resendAt).toISOString(),
    sendsLeft,
    attemptsLeft: Math.max(0, MAX_FAILED_TOTAL - row.failedAttempts),
    locked: row.lockedAt !== null,
  }
}

/** hooks.signerVerification: null for recipients without SMS verification (and for cc recipients). */
export function createSmsVerificationHook(rt: SmsRuntime) {
  return async (cookie: string | undefined, input: { recipientId: string }): Promise<SmsVerificationView | null> => {
    const [hit] = await rt.deps.db
      .select({ sms: smsRecipients, role: recipients.role })
      .from(smsRecipients)
      .innerJoin(recipients, eq(recipients.id, smsRecipients.recipientId))
      .where(eq(smsRecipients.recipientId, input.recipientId))
      .limit(1)
    if (!hit || hit.role !== 'signer') return null
    return verificationView(rt, hit.sms, await hasSmsSession(rt, hit.sms, cookie))
  }
}

/**
 * hooks.recipientVerificationRequired: true exactly when createSmsVerificationHook returns a view (an SMS
 * setting on a signer), whatever the browser. Completion mail then sends only the link (task #129).
 */
export function createSmsRequiredHook(rt: SmsRuntime) {
  return async (input: { recipientId: string }): Promise<boolean> => {
    const [hit] = await rt.deps.db
      .select({ role: recipients.role })
      .from(smsRecipients)
      .innerJoin(recipients, eq(recipients.id, smsRecipients.recipientId))
      .where(eq(smsRecipients.recipientId, input.recipientId))
      .limit(1)
    return hit?.role === 'signer'
  }
}

// ---- signer actions ----

const smsActor = (r: RecipientRow) => recipientActor(r)

function rateLimited(message: string, retryAt: number, now: number): AppError {
  const seconds = Math.max(1, Math.ceil((retryAt - now) / 1000))
  return new AppError('rate_limited', message, { retryAfterSeconds: seconds }, { 'Retry-After': String(seconds) })
}

async function requireSmsRow(rt: SmsRuntime, ctx: SignerContext): Promise<SmsRecipientRow> {
  const row = ctx.recipient.role === 'signer' ? await getSmsRecipient(rt, ctx.recipient.id) : null
  if (!row) throw new AppError('not_found', 'Text-message verification is not set up for this signing link.')
  if (row.lockedAt) throw new AppError('verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: 'sms' })
  return row
}

/** Text a fresh code to the recipient (cooldown, daily limit, monthly credits). Returns the new state. */
export async function sendCode(rt: SmsRuntime, ctx: SignerContext, meta: RequestMeta): Promise<SmsVerificationView> {
  const { deps } = rt
  const row = await requireSmsRow(rt, ctx)
  if (!rt.sender) throw new AppError('invalid_state', 'Text messages are not available on this server right now. Contact the sender.')
  const now = deps.clock()

  const codes = await recentCodes(rt, row)
  if (codes.length >= MAX_SENDS_PER_DAY) {
    throw rateLimited('You have requested too many codes. Try again later or contact the sender.', codes.at(-1)!.createdAt.getTime() + SEND_WINDOW_MS, now.getTime())
  }
  const { overage } = await reserveCredit(deps, rt.credits, ctx.envelope.workspaceId)

  // Atomic cooldown: only one concurrent request can move last_sent_at forward.
  const cutoff = new Date(now.getTime() - RESEND_COOLDOWN_MS)
  const claimed = await deps.db
    .update(smsRecipients)
    .set({ lastSentAt: now })
    .where(
      and(
        eq(smsRecipients.recipientId, row.recipientId),
        eq(smsRecipients.revision, row.revision),
        isNull(smsRecipients.lockedAt),
        sql`(${smsRecipients.lastSentAt} IS NULL OR ${smsRecipients.lastSentAt} <= ${cutoff.getTime()})`,
      ),
    )
    .returning({ id: smsRecipients.recipientId })
  if (claimed.length === 0) {
    const fresh = await getSmsRecipient(rt, row.recipientId)
    if (fresh?.lockedAt) throw new AppError('verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: 'sms' })
    const last = fresh?.lastSentAt?.getTime() ?? now.getTime()
    throw rateLimited('A code was just sent. Wait a moment before asking for another one.', last + RESEND_COOLDOWN_MS, now.getTime())
  }

  const code = generateCode()
  const codeId = newId('smc')
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS)
  await deps.db.transaction(async (tx) => {
    // A new code replaces any outstanding one.
    await tx.update(smsCodes).set({ consumedAt: now }).where(and(eq(smsCodes.recipientId, row.recipientId), isNull(smsCodes.consumedAt)))
    await tx.insert(smsCodes).values({
      id: codeId,
      recipientId: row.recipientId,
      revision: row.revision,
      codeHash: hashCode(row.recipientId, code),
      delivery: 'pending',
      provider: rt.sender!.name,
      createdAt: now,
      expiresAt,
    })
  })

  const phoneMasked = maskPhone(row.phoneE164)
  const base = { recipientId: ctx.recipient.id, recipientName: ctx.recipient.name, phoneMasked, codeId }
  try {
    const result = await rt.sender.send({
      to: row.phoneE164,
      body: smsBody(code, deps.config.appUrl),
      meta: { kind: 'sms_verification', envelopeId: ctx.envelope.id, recipientId: ctx.recipient.id, code },
    })
    await runInTx(deps.db, async (tx) => {
      const at = deps.clock()
      await tx.update(smsCodes).set({ delivery: 'sent', providerMessageId: result.providerMessageId }).where(eq(smsCodes.id, codeId))
      await recordUsage(tx, {
        workspaceId: ctx.envelope.workspaceId,
        envelopeId: ctx.envelope.id,
        recipientId: ctx.recipient.id,
        at,
        overage,
        provider: rt.sender!.name,
        providerMessageId: result.providerMessageId,
      })
      await recordEvent(deps, tx, {
        envelopeId: ctx.envelope.id,
        type: 'recipient.sms_sent',
        actor: smsActor(ctx.recipient),
        meta,
        data: { ...base, provider: rt.sender!.name, expiresAt: expiresAt.toISOString() },
      })
    })
  } catch (err) {
    deps.log.warn('sms delivery failed', { envelopeId: ctx.envelope.id, recipientId: ctx.recipient.id, error: err instanceof SmsDeliveryError ? err.message : String(err) })
    await runInTx(deps.db, async (tx) => {
      await tx.update(smsCodes).set({ delivery: 'failed', consumedAt: deps.clock() }).where(eq(smsCodes.id, codeId))
      await recordEvent(deps, tx, {
        envelopeId: ctx.envelope.id,
        type: 'recipient.sms_failed',
        actor: smsActor(ctx.recipient),
        meta,
        data: { ...base, reason: 'delivery_failed' },
      })
    })
    throw new AppError('internal', 'We could not send the text message. Try again in a minute, or contact the sender.')
  }
  return verificationView(rt, (await getSmsRecipient(rt, row.recipientId))!, false)
}

/** The text: short, no document details (lock screens), with an origin-bound line for WebOTP autofill. */
export function smsBody(code: string, appUrl: string): string {
  let host = ''
  try {
    host = new URL(appUrl).hostname
  } catch {
    host = ''
  }
  const lines = [`Your Quillsign signing code is ${code}. It expires in 10 minutes. Do not share it with anyone.`]
  if (host) lines.push('', `@${host} #${code}`)
  return lines.join('\n')
}

export type VerifyOutcome = { ok: true; sessionValue: string } | { ok: false; error: AppError }

/** Check a code. On success creates an SMS session (the caller sets the cookie). Wrong codes count toward lockout. */
export async function verifyCode(rt: SmsRuntime, ctx: SignerContext, meta: RequestMeta, input: string): Promise<VerifyOutcome> {
  const { deps } = rt
  const row = await requireSmsRow(rt, ctx)
  const code = normalizeCode(input)
  if (!code) throw validationFailed([{ path: 'code', message: 'Enter the 6-digit code from the text message.' }])
  const now = deps.clock()

  const [current] = await deps.db
    .select()
    .from(smsCodes)
    .where(and(eq(smsCodes.recipientId, row.recipientId), eq(smsCodes.revision, row.revision), isNull(smsCodes.consumedAt), eq(smsCodes.delivery, 'sent')))
    .orderBy(desc(smsCodes.createdAt))
    .limit(1)
  if (!current || current.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('invalid_state', 'This code has expired or was replaced. Request a new code.', { reason: 'code_expired' })
  }
  const phoneMasked = maskPhone(row.phoneE164)
  const base = { recipientId: ctx.recipient.id, recipientName: ctx.recipient.name, phoneMasked, codeId: current.id }

  if (verifyCodeHash(current.codeHash, row.recipientId, code)) {
    const sessionValue = randomBytes(32).toString('base64url')
    const ok = await runInTx(deps.db, async (tx) => {
      const used = await tx
        .update(smsCodes)
        .set({ consumedAt: now })
        .where(and(eq(smsCodes.id, current.id), isNull(smsCodes.consumedAt)))
        .returning({ id: smsCodes.id })
      const still = await tx
        .update(smsRecipients)
        .set({ failedAttempts: 0, verifiedAt: now, updatedAt: now })
        .where(and(eq(smsRecipients.recipientId, row.recipientId), eq(smsRecipients.revision, row.revision), isNull(smsRecipients.lockedAt)))
        .returning({ id: smsRecipients.recipientId })
      if (used.length === 0 || still.length === 0) return false
      await tx.insert(smsSessions).values({
        id: sha256HexSync(sessionValue),
        recipientId: row.recipientId,
        revision: row.revision,
        createdAt: now,
        expiresAt: new Date(now.getTime() + SMS_SESSION_MS),
      })
      await recordEvent(deps, tx, { envelopeId: ctx.envelope.id, type: 'recipient.sms_verified', actor: smsActor(ctx.recipient), meta, data: base })
      return true
    })
    if (!ok) throw new AppError('invalid_state', 'This code was already used or replaced. Request a new code.', { reason: 'code_expired' })
    return { ok: true, sessionValue }
  }

  const result = await runInTx(deps.db, async (tx) => {
    const [c] = await tx
      .update(smsCodes)
      .set({ attempts: sql`${smsCodes.attempts} + 1` })
      .where(eq(smsCodes.id, current.id))
      .returning({ attempts: smsCodes.attempts })
    const codeBurned = (c?.attempts ?? MAX_ATTEMPTS_PER_CODE) >= MAX_ATTEMPTS_PER_CODE
    if (codeBurned) await tx.update(smsCodes).set({ consumedAt: now }).where(eq(smsCodes.id, current.id))
    const [r] = await tx
      .update(smsRecipients)
      .set({ failedAttempts: sql`${smsRecipients.failedAttempts} + 1`, updatedAt: now })
      .where(eq(smsRecipients.recipientId, row.recipientId))
      .returning({ failed: smsRecipients.failedAttempts })
    const failed = r?.failed ?? MAX_FAILED_TOTAL
    const locked = failed >= MAX_FAILED_TOTAL
    if (locked) await tx.update(smsRecipients).set({ lockedAt: now }).where(eq(smsRecipients.recipientId, row.recipientId))
    const attemptsLeft = Math.max(0, MAX_FAILED_TOTAL - failed)
    await recordEvent(deps, tx, {
      envelopeId: ctx.envelope.id,
      type: 'recipient.sms_failed',
      actor: smsActor(ctx.recipient),
      meta,
      data: { ...base, reason: 'wrong_code', attemptsLeft, codeBurned, locked },
    })
    return { attemptsLeft, codeBurned, locked }
  })
  if (result.locked) {
    return { ok: false, error: new AppError('verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: 'sms' }) }
  }
  const message = result.codeBurned ? 'That code is not correct. Request a new code to try again.' : 'That code is not correct.'
  return { ok: false, error: new AppError('verification_required', message, { method: 'sms', attemptsLeft: result.attemptsLeft, codeBurned: result.codeBurned }) }
}

// ---- sender configuration ----

export function toSetting(row: SmsRecipientRow): SmsRecipientSetting {
  return { recipientId: row.recipientId, phoneMasked: maskPhone(row.phoneE164), verifiedAt: iso(row.verifiedAt), locked: row.lockedAt !== null }
}

export async function listForEnvelope(rt: SmsRuntime, envelopeId: string): Promise<SmsRecipientSetting[]> {
  const rows = await rt.deps.db
    .select({ sms: smsRecipients })
    .from(smsRecipients)
    .innerJoin(recipients, eq(recipients.id, smsRecipients.recipientId))
    .where(eq(smsRecipients.envelopeId, envelopeId))
    .orderBy(asc(recipients.position))
  return rows.map((r) => toSetting(r.sms))
}

type EnvelopeLike = { id: string; workspaceId: string; status: string }
type ActorLike = Parameters<typeof recordEvent>[2]['actor']

export async function loadEditableRecipient(rt: SmsRuntime, envelope: EnvelopeLike, recipientId: string): Promise<RecipientRow> {
  if (envelope.status !== 'draft' && envelope.status !== 'sent') {
    throw new AppError('invalid_state', 'Text-message verification can only be changed while the envelope is a draft or out for signature.')
  }
  const [r] = await rt.deps.db
    .select()
    .from(recipients)
    .where(and(eq(recipients.id, recipientId), eq(recipients.envelopeId, envelope.id)))
    .limit(1)
  if (!r) throw new AppError('not_found', 'Recipient not found.')
  if (r.role !== 'signer') throw validationFailed([{ path: 'recipientId', message: 'Only signers can be asked for a text-message code.' }])
  if (r.status === 'signed' || r.status === 'declined') throw new AppError('invalid_state', 'This recipient has already finished.')
  return r
}

/**
 * Require (or change) the phone for a recipient. Every save bumps the revision: earlier codes and verified
 * browsers stop counting, the lockout and limits reset. Recorded as recipient.corrected once the envelope is sent.
 */
export async function setRecipientPhone(
  rt: SmsRuntime,
  input: { envelope: EnvelopeLike; recipient: RecipientRow; phoneE164: string; actor: ActorLike; meta: RequestMeta },
): Promise<SmsRecipientSetting> {
  const { deps } = rt
  const { envelope, recipient } = input
  const now = deps.clock()
  await runInTx(deps.db, async (tx) => {
    await tx
      .insert(smsRecipients)
      .values({ recipientId: recipient.id, envelopeId: envelope.id, workspaceId: envelope.workspaceId, phoneE164: input.phoneE164, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: smsRecipients.recipientId,
        set: {
          phoneE164: input.phoneE164,
          revision: sql`${smsRecipients.revision} + 1`,
          failedAttempts: 0,
          lockedAt: null,
          lastSentAt: null,
          verifiedAt: null,
          updatedAt: now,
        },
      })
    await tx.delete(smsSessions).where(eq(smsSessions.recipientId, recipient.id))
    await tx.update(smsCodes).set({ consumedAt: now }).where(and(eq(smsCodes.recipientId, recipient.id), isNull(smsCodes.consumedAt)))
    if (envelope.status === 'sent') {
      await recordEvent(deps, tx, {
        envelopeId: envelope.id,
        type: 'recipient.corrected',
        actor: input.actor,
        meta: input.meta,
        data: { recipientId: recipient.id, recipientName: recipient.name, change: 'sms_verification', phoneMasked: maskPhone(input.phoneE164) },
      })
    }
  })
  return toSetting((await getSmsRecipient(rt, recipient.id))!)
}

export async function removeRecipientPhone(
  rt: SmsRuntime,
  input: { envelope: EnvelopeLike; recipient: RecipientRow; actor: ActorLike; meta: RequestMeta },
): Promise<boolean> {
  const { deps } = rt
  const { envelope, recipient } = input
  return runInTx(deps.db, async (tx) => {
    const gone = await tx.delete(smsRecipients).where(eq(smsRecipients.recipientId, recipient.id)).returning({ id: smsRecipients.recipientId })
    if (gone.length === 0) return false
    await tx.delete(smsSessions).where(eq(smsSessions.recipientId, recipient.id))
    if (envelope.status === 'sent') {
      await recordEvent(deps, tx, {
        envelopeId: envelope.id,
        type: 'recipient.corrected',
        actor: input.actor,
        meta: input.meta,
        data: { recipientId: recipient.id, recipientName: recipient.name, change: 'sms_verification_removed' },
      })
    }
    return true
  })
}
