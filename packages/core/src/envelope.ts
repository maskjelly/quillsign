import type { EnvelopeStatus, FieldKind, Id, PageInfo, RecipientRole, RecipientStatus } from './api/common'
import type { SendProblem } from './api/envelopes'

// Envelope state machine and routing (docs/ARCHITECTURE.md §4, decisions arch:state-machine,
// product:vocabulary). Pure functions: no I/O, no clock reads (callers pass `now`). Owner: core (#1).

export const ENVELOPE_STATUSES = ['draft', 'sent', 'completed', 'declined', 'voided', 'expired'] as const satisfies readonly EnvelopeStatus[]
export const TERMINAL_STATUSES = ['completed', 'declined', 'voided', 'expired'] as const satisfies readonly EnvelopeStatus[]

/** Allowed envelope transitions. Deleting a draft is not a transition (the row is removed). */
export const ENVELOPE_TRANSITIONS: Readonly<Record<EnvelopeStatus, readonly EnvelopeStatus[]>> = {
  draft: ['sent'],
  sent: ['completed', 'declined', 'voided', 'expired'],
  completed: [],
  declined: [],
  voided: [],
  expired: [],
}

/** Thrown by the assert* helpers. `code` is the API ErrorCode the server should answer with. */
export class EnvelopeStateError extends Error {
  readonly code = 'invalid_state' as const
  constructor(message: string) {
    super(message)
    this.name = 'EnvelopeStateError'
  }
}

export function canTransition(from: EnvelopeStatus, to: EnvelopeStatus): boolean {
  return ENVELOPE_TRANSITIONS[from].includes(to)
}

export function assertTransition(from: EnvelopeStatus, to: EnvelopeStatus): void {
  if (!canTransition(from, to)) throw new EnvelopeStateError(`An envelope that is ${from} cannot become ${to}.`)
}

export function isTerminal(status: EnvelopeStatus): boolean {
  return (TERMINAL_STATUSES as readonly EnvelopeStatus[]).includes(status)
}

/** Title, message, documents, recipients, fields, expiry and access codes change only in draft. */
export function isEditable(status: EnvelopeStatus): boolean {
  return status === 'draft'
}

export function assertEditable(status: EnvelopeStatus): void {
  if (!isEditable(status)) throw new EnvelopeStateError(`This envelope is ${status}; only drafts can be edited.`)
}

// ---- routing ----

/** The recipient fields routing needs; the API Recipient and DB rows both satisfy it. */
export interface RoutingRecipient {
  id: Id
  role: RecipientRole
  status: RecipientStatus
  routingOrder: number
}

const signers = <R extends RoutingRecipient>(rs: readonly R[]) => rs.filter((r) => r.role === 'signer')

/**
 * The current routing step: the lowest routingOrder among signers that have not signed.
 * cc recipients never act and are ignored. null when there are no signers or all have signed.
 */
export function currentRoutingOrder(recipients: readonly RoutingRecipient[]): number | null {
  let min: number | null = null
  for (const r of signers(recipients)) {
    if (r.status === 'signed') continue
    if (min === null || r.routingOrder < min) min = r.routingOrder
  }
  return min
}

/** Signers of the current step that have not been invited yet (status 'pending'). */
export function invitableRecipients<R extends RoutingRecipient>(recipients: readonly R[]): R[] {
  const step = currentRoutingOrder(recipients)
  if (step === null || hasDeclined(recipients)) return []
  return signers(recipients).filter((r) => r.routingOrder === step && r.status === 'pending')
}

/** True when the envelope has at least one signer and every signer has signed. */
export function isSigningComplete(recipients: readonly RoutingRecipient[]): boolean {
  const s = signers(recipients)
  return s.length > 0 && s.every((r) => r.status === 'signed')
}

export function hasDeclined(recipients: readonly RoutingRecipient[]): boolean {
  return recipients.some((r) => r.status === 'declined')
}

export interface AfterSignedResult<R extends RoutingRecipient> {
  /** The recipients with `recipientId` marked signed (other statuses unchanged). */
  recipients: R[]
  /** Every signer has signed: run completion. */
  complete: boolean
  /** Signers of the next step to invite in the same transaction (empty when the step is not finished). */
  toInvite: R[]
}

/** What happens when `recipientId` signs: mark them signed, then either complete or invite the next step. */
export function afterRecipientSigned<R extends RoutingRecipient>(recipients: readonly R[], recipientId: Id): AfterSignedResult<R> {
  if (!recipients.some((r) => r.id === recipientId)) throw new RangeError(`Unknown recipient ${recipientId}`)
  const next = recipients.map((r) => (r.id === recipientId ? { ...r, status: 'signed' as const } : r))
  const complete = isSigningComplete(next)
  return { recipients: next, complete, toInvite: complete ? [] : invitableRecipients(next) }
}

/** A sent envelope whose expiry has passed (lazy expiry check, §4.1). */
export function isPastExpiry(status: EnvelopeStatus, expiresAt: Date | string | null, now: Date): boolean {
  if (status !== 'sent' || expiresAt === null) return false
  return now.getTime() >= toDate(expiresAt).getTime()
}

export const MIN_EXPIRY_DAYS = 1
export const MAX_EXPIRY_DAYS = 365
export const DEFAULT_EXPIRY_DAYS = 30

/** expires_at = sentAt + expiryDays (whole days, clamped to 1..365). */
export function expiresAtFor(sentAt: Date, expiryDays: number): Date {
  const days = Math.min(MAX_EXPIRY_DAYS, Math.max(MIN_EXPIRY_DAYS, Math.round(expiryDays)))
  return new Date(sentAt.getTime() + days * 86_400_000)
}

export type SignerTurn =
  | { ok: true }
  | { ok: false; code: 'invalid_state' | 'not_your_turn' | 'token_expired'; message: string }

export interface SignerTurnInput<R extends RoutingRecipient> {
  envelopeStatus: EnvelopeStatus
  expiresAt: Date | string | null
  now: Date
  /** The acting recipient. */
  recipient: R
  /** All recipients of the envelope (including `recipient`). */
  recipients: readonly R[]
}

/**
 * May this recipient act (consent, submit, decline) right now? (§4.2) Requires: envelope sent and not
 * expired, recipient is a signer in status sent|viewed, and their routingOrder is the current step.
 */
export function signerTurn<R extends RoutingRecipient>(input: SignerTurnInput<R>): SignerTurn {
  const { envelopeStatus, recipient } = input
  if (envelopeStatus !== 'sent') return { ok: false, code: 'invalid_state', message: `This document is ${envelopeStatus}.` }
  if (isPastExpiry(envelopeStatus, input.expiresAt, input.now)) {
    return { ok: false, code: 'token_expired', message: 'This signing request has expired.' }
  }
  if (recipient.role !== 'signer') return { ok: false, code: 'invalid_state', message: 'This recipient only receives a copy.' }
  if (recipient.status === 'signed') return { ok: false, code: 'invalid_state', message: 'You have already signed.' }
  if (recipient.status === 'declined') return { ok: false, code: 'invalid_state', message: 'You declined to sign.' }
  if (recipient.status === 'pending' || recipient.routingOrder !== currentRoutingOrder(input.recipients)) {
    return { ok: false, code: 'not_your_turn', message: 'It is not your turn to sign yet.' }
  }
  return { ok: true }
}

// ---- send validation ----

export interface SendCheckInput {
  documents: { id: Id; pages: PageInfo[] }[]
  recipients: { id: Id; role: RecipientRole }[]
  fields: { id: Id; recipientId: Id; documentId: Id; kind: FieldKind; page: number; x: number; y: number; w: number; h: number }[]
  limits?: {
    /** Plan limit signers_per_envelope (null = unlimited). */
    signersPerEnvelope?: number | null
    /** Free plan: max pages across all documents of the envelope (null = unlimited). */
    maxPages?: number | null
  }
  /** Pass false to report email_not_verified (cloud mode). Omitted/true = not checked. */
  emailVerified?: boolean
}

/** Tolerance for floating point drift when a field touches the page edge. */
const EDGE_EPSILON = 0.01

/**
 * Every reason the draft cannot be sent (§4.1); empty = sendable. Quota (envelopes_per_month) is not
 * checked here: that is a 402 quota_exceeded decided by the server.
 */
export function validateForSend(input: SendCheckInput): SendProblem[] {
  const problems: SendProblem[] = []
  if (input.emailVerified === false) problems.push({ code: 'email_not_verified' })
  if (input.documents.length === 0) problems.push({ code: 'no_documents' })

  const signerList = input.recipients.filter((r) => r.role === 'signer')
  if (signerList.length === 0) problems.push({ code: 'no_signers' })

  const signerLimit = input.limits?.signersPerEnvelope
  if (signerLimit != null && signerList.length > signerLimit) {
    problems.push({ code: 'too_many_signers', limit: signerLimit, signers: signerList.length })
  }
  const pageLimit = input.limits?.maxPages
  const totalPages = input.documents.reduce((n, d) => n + d.pages.length, 0)
  if (pageLimit != null && totalPages > pageLimit) problems.push({ code: 'too_many_pages', limit: pageLimit, pages: totalPages })

  const signerIds = new Set(signerList.map((r) => r.id))
  const withSignature = new Set(input.fields.filter((f) => f.kind === 'signature' && signerIds.has(f.recipientId)).map((f) => f.recipientId))
  for (const s of signerList) {
    if (!withSignature.has(s.id)) problems.push({ code: 'signer_without_signature_field', recipientId: s.id })
  }

  const docs = new Map(input.documents.map((d) => [d.id, d]))
  for (const f of input.fields) {
    const page = docs.get(f.documentId)?.pages[f.page]
    // A field of a removed recipient/document or outside its page cannot be stamped: report it as out of bounds.
    if (!page || !signerIds.has(f.recipientId) || !isFieldInPage(f, page)) problems.push({ code: 'field_out_of_bounds', fieldId: f.id })
  }
  return problems
}

/** Box lies within the displayed page (display-space points). */
export function isFieldInPage(f: { page: number; x: number; y: number; w: number; h: number }, page: PageInfo): boolean {
  const nums = [f.x, f.y, f.w, f.h]
  if (!nums.every(Number.isFinite) || !Number.isInteger(f.page) || f.page < 0) return false
  return f.w > 0 && f.h > 0 && f.x >= -EDGE_EPSILON && f.y >= -EDGE_EPSILON
    && f.x + f.w <= page.width + EDGE_EPSILON && f.y + f.h <= page.height + EDGE_EPSILON
}

// ---- small helpers ----

export const RECIPIENT_COLOR_COUNT = 8

/**
 * Colour slot for a new recipient (decision design:recipient-colors): the lowest slot 0..7 not in use;
 * when all 8 are used, cycle by count so colours stay spread out.
 */
export function nextColorIndex(existing: readonly number[]): number {
  const used = new Set(existing.filter((i) => Number.isInteger(i) && i >= 0 && i < RECIPIENT_COLOR_COUNT))
  for (let i = 0; i < RECIPIENT_COLOR_COUNT; i++) if (!used.has(i)) return i
  return existing.length % RECIPIENT_COLOR_COUNT
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** date_signed value (§11): Intl 'en-US' { dateStyle: 'long' } in the signer's IANA zone, UTC when absent/invalid. */
export function formatDateSigned(date: Date, timeZone?: string | null): string {
  const tz = timeZone && isValidTimeZone(timeZone) ? timeZone : 'UTC'
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: tz }).format(date)
}

function toDate(v: Date | string): Date {
  return typeof v === 'string' ? new Date(v) : v
}
