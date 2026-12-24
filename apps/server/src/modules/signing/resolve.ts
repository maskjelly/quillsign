import { and, eq, gt } from 'drizzle-orm'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { AppEnv, Deps } from '../../platform/context'
import { randomToken, sha256HexSync } from '../../platform/crypto'
import { AppError } from '../../platform/errors'
import { getEnvelopeRow, loadRecipients, type EnvelopeRow, type RecipientRow } from '../envelopes/load'
import { expireIfDue } from '../envelopes/service'
import { signerSessions, signingTokens } from './schema'
import { hashToken, TOKEN_RE } from './tokens'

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
  unlocked: boolean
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

  return { tokenId: row.id, scope, envelope, recipient, recipients, unlocked: await hasSignerSession(c, recipient) }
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

/** Create a signer session for an access-code recipient and set the qs_signer cookie. */
export async function startSignerSession(c: Context<AppEnv>, deps: Deps, recipientId: string): Promise<void> {
  const value = randomToken(32)
  const now = deps.clock()
  await deps.db.insert(signerSessions).values({
    id: sha256HexSync(value),
    recipientId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SIGNER_SESSION_MS),
  })
  setCookie(c, SIGNER_COOKIE, value, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: deps.config.secureCookies,
    path: '/api/sign',
    maxAge: SIGNER_SESSION_MS / 1000,
  })
}


/** Every signer endpoint except the initial GET needs the access code passed, when one is set. */
export function assertUnlocked(ctx: SignerContext): void {
  if (!ctx.unlocked) {
    throw new AppError('access_code_required', 'Enter the access code from the sender to continue.', {
      attemptsLeft: Math.max(0, 5 - ctx.recipient.accessCodeFailures),
    })
  }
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
