import { and, eq, gt } from 'drizzle-orm'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { AppEnv, Deps } from '../../platform/context'
import { randomToken, sha256HexSync } from '../../platform/crypto'
import type { SignerVerificationView } from '@quillsign/core'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { getEnvelopeRow, loadRecipients, type EnvelopeRow, type RecipientRow } from '../envelopes/load'
import { expireIfDue } from '../envelopes/service'
import { signerSessions, signingTokens } from './schema'
import { persistedVerificationMethod, unavailableVerificationView } from './persisted-verification'
import { EMBEDDED_SESSION_MS, hashToken, TOKEN_RE } from './tokens'

// Token scope resolution (docs/ARCHITECTURE.md §5): path token -> (envelope, recipient, scope), plus the
// optional access-code signer session (cookie qs_signer, Path=/api/sign, 12 h, stored hashed).

export const SIGNER_COOKIE = 'qs_signer'
const SIGNER_SESSION_MS = 12 * 60 * 60 * 1000

/**
 * - `sign`: envelope is out for signature; the recipient may view and (subject to routing) act.
 * - `download`: envelope completed and inside the download window: read + download only.
 * - `closed`: voided / declined / expired: GET view only, explaining the state.
 */
export type TokenScope = 'sign' | 'download' | 'closed'

export interface SignerContext {
  tokenId: string
  scope: TokenScope
  envelope: EnvelopeRow
  recipient: RecipientRow
  recipients: RecipientRow[]
  /** Access code passed in this browser (or none configured). */
  accessCodePassed: boolean
  /** Extra verification required by a plugin (ee SMS code), null when none. */
  verification: SignerVerificationView | null
  /** A stored verification requirement whose verifier is not loaded: never unlocks (task #207). */
  verificationUnavailable?: boolean
  /** accessCodePassed and (no verification or verification.verified): may see documents and act. */
  unlocked: boolean
  /** Opened from an ee embedded signing session: the sender's app authenticated the signer (docs/EMBEDDING.md). */
  embedded: boolean
  /** Opened from a dashboard "Sign now" link: a signed-in Quillsign account, not the emailed link, reached it (#153). */
  viaAccount: boolean
}

const invalid = () => new AppError('token_invalid', 'This signing link is not valid. Ask the sender for a new one.')

export async function resolveSignerToken(c: Context<AppEnv>, token: string): Promise<SignerContext> {
  const deps = c.get('deps')
  if (!TOKEN_RE.test(token)) throw invalid()
  const [row] = await deps.db.select().from(signingTokens).where(eq(signingTokens.tokenHash, hashToken(token))).limit(1)
  if (!row || row.revokedAt) throw invalid()

  const now = deps.clock()
  const envelope = await expireIfDue(deps, await getEnvelopeRow(deps.db, row.envelopeId))
  const recipients = await loadRecipients(deps.db, envelope.id)
  const recipient = recipients.find((r) => r.id === row.recipientId)
  if (!recipient) throw invalid()

  const embedded = row.purpose === 'embedded'
  if (embedded) {
    // Embedded session links expire in every scope; the first use turns the open-by deadline into the session window.
    if (now.getTime() > row.expiresAt.getTime()) throw new AppError('token_expired', 'This signing session has expired. Return to the app you came from to start again.')
    if (!row.lastUsedAt) {
      const sessionEnd = Math.min(now.getTime() + EMBEDDED_SESSION_MS, envelope.expiresAt?.getTime() ?? Infinity)
      row.expiresAt = new Date(Math.max(sessionEnd, row.expiresAt.getTime()))
      row.lastUsedAt = now
      await deps.db.update(signingTokens).set({ expiresAt: row.expiresAt, lastUsedAt: now }).where(eq(signingTokens.id, row.id))
    }
  }

  let scope: TokenScope
  if (envelope.status === 'completed') {
    const until = (envelope.completedAt?.getTime() ?? 0) + deps.config.signerDownloadDays * 86_400_000
    if (now.getTime() > until) throw new AppError('token_expired', 'This download link has expired. Ask the sender for a copy.')
    scope = 'download'
  } else if (envelope.status === 'sent') {
    if (now.getTime() > row.expiresAt.getTime()) throw new AppError('token_expired', 'This signing link has expired.')
    scope = 'sign'
  } else if (envelope.status === 'draft') {
    throw invalid()
  } else {
    scope = 'closed'
  }

  // Remember use (at most once a minute per token, to keep GETs cheap).
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
    await deps.db.update(signingTokens).set({ lastUsedAt: now }).where(eq(signingTokens.id, row.id))
  }

  // An embedded session is authenticated by the sender's app that opened it. Third-party iframes cannot carry
  // the qs_signer / SMS cookies, so access-code and SMS checks are not asked again (docs/EMBEDDING.md).
  const accessCodePassed = embedded || (await hasSignerSession(c, recipient))
  let verification: SignerVerificationView | null = null
  let verificationUnavailable = false
  if (scope !== 'closed' && !embedded) {
    if (deps.hooks.signerVerification) {
      verification = await deps.hooks.signerVerification(c, { envelopeId: envelope.id, workspaceId: envelope.workspaceId, recipientId: recipient.id })
    } else if (await persistedVerificationMethod(deps.db, recipient.id)) {
      // A stored SMS requirement with no verifier loaded (e.g. an ee database opened in Community): fail closed (#207).
      verification = unavailableVerificationView()
      verificationUnavailable = true
    }
  }
  return withAccessCode({ tokenId: row.id, scope, envelope, recipient, recipients, accessCodePassed, verification, verificationUnavailable, unlocked: false, embedded, viaAccount: row.purpose === 'account' }, accessCodePassed)
}

/** Recompute `unlocked` after the access code state changed (e.g. the code was just entered). */
export function withAccessCode(ctx: SignerContext, accessCodePassed: boolean): SignerContext {
  return { ...ctx, accessCodePassed, unlocked: accessCodePassed && !ctx.verificationUnavailable && (!ctx.verification || ctx.verification.verified) }
}

async function hasSignerSession(c: Context<AppEnv>, recipient: RecipientRow): Promise<boolean> {
  if (!recipient.accessCodeHash) return true
  const cookie = getCookie(c, SIGNER_COOKIE)
  if (!cookie || cookie.length > 128) return false
  const { db, clock } = c.get('deps')
  const [s] = await db
    .select({ id: signerSessions.id })
    .from(signerSessions)
    .where(and(eq(signerSessions.id, sha256HexSync(cookie)), eq(signerSessions.recipientId, recipient.id), gt(signerSessions.expiresAt, clock())))
    .limit(1)
  return !!s
}

/** Insert a signer session row (inside the caller's transaction) and return the raw cookie value. */
export async function createSignerSession(deps: Pick<Deps, 'clock'>, db: Db | Tx, recipientId: string): Promise<string> {
  const value = randomToken(32)
  const now = deps.clock()
  await db.insert(signerSessions).values({
    id: sha256HexSync(value),
    recipientId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SIGNER_SESSION_MS),
  })
  return value
}

/** Set the qs_signer cookie for a session created by createSignerSession. */
export function setSignerCookie(c: Context<AppEnv>, deps: Pick<Deps, 'config'>, value: string): void {
  setCookie(c, SIGNER_COOKIE, value, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: deps.config.secureCookies,
    path: '/api/sign',
    maxAge: SIGNER_SESSION_MS / 1000,
  })
}

/** Create a signer session for an access-code recipient and set the qs_signer cookie. */
export async function startSignerSession(c: Context<AppEnv>, deps: Deps, recipientId: string): Promise<void> {
  setSignerCookie(c, deps, await createSignerSession(deps, deps.db, recipientId))
}


/** Every signer endpoint except the initial GET needs the access code passed, when one is set. */
export function assertUnlocked(ctx: SignerContext): void {
  if (ctx.unlocked) return
  if (!ctx.accessCodePassed) {
    throw new AppError('access_code_required', 'Enter the access code from the sender to continue.', {
      attemptsLeft: Math.max(0, 5 - ctx.recipient.accessCodeFailures),
    })
  }
  if (ctx.verificationUnavailable) {
    throw new AppError('verification_unavailable', 'This document needs a verification step that is not available right now. Ask the sender for help.', { method: ctx.verification?.method ?? 'sms' })
  }
  const v = ctx.verification
  if (v?.locked) throw new AppError('verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: v.method })
  throw new AppError('verification_required', 'Enter the code we texted you to continue.', { method: v?.method ?? 'sms', attemptsLeft: v?.attemptsLeft ?? 0 })
}

/** Scope gate for endpoints that act on a document in progress. */
export function assertSignScope(ctx: SignerContext): void {
  if (ctx.scope !== 'sign') throw new AppError('envelope_closed', closedMessage(ctx.envelope.status))
}

export function closedMessage(status: EnvelopeRow['status']): string {
  switch (status) {
    case 'completed':
      return 'Everyone has signed this document. Download the completed copy instead.'
    case 'declined':
      return 'This document was declined, so it can no longer be signed.'
    case 'voided':
      return 'The sender cancelled this document.'
    case 'expired':
      return 'This document expired before everyone signed.'
    default:
      return 'This document is not available.'
  }
}
