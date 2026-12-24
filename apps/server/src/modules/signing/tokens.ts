import { newId, randomToken } from '@quillsign/core'
import { and, eq, isNull } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { sha256HexSync } from '../../platform/crypto'
import type { Db, Tx } from '../../platform/db'
import { signingTokens, type SigningTokenPurpose } from './schema'

// Signer link tokens (docs/ARCHITECTURE.md §5, decisions arch:signing-tokens, product:signer-security).
// 32 CSPRNG bytes, base64url (43 chars). Only sha256(token) is stored; lookup is by hash.

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function hashToken(token: string): string {
  return sha256HexSync(token)
}

export function signLink(appUrl: string, token: string): string {
  return `${appUrl}/sign/${token}`
}

/**
 * Embedded session tokens (purpose 'embedded', issued by ee): `expiresAt` is the deadline to OPEN the link.
 * The first use starts the session, which then lasts EMBEDDED_SESSION_MS (capped by the envelope expiry).
 * Unlike emailed links they never outlive that window, not even for downloads after completion.
 */
export const EMBEDDED_SESSION_MS = 60 * 60 * 1000

/** Issue a new token for a recipient; returns the raw token (only ever placed in the mail link). */
export async function issueSigningToken(
  deps: Pick<Deps, 'clock'>,
  tx: Db | Tx,
  input: { envelopeId: string; recipientId: string; expiresAt: Date; purpose?: SigningTokenPurpose },
): Promise<string> {
  return (await issueSigningTokenRow(deps, tx, input)).token
}

/** issueSigningToken that also returns the row id (ee embedded sessions keep a reference to it). */
export async function issueSigningTokenRow(
  deps: Pick<Deps, 'clock'>,
  tx: Db | Tx,
  input: { envelopeId: string; recipientId: string; expiresAt: Date; purpose?: SigningTokenPurpose },
): Promise<{ id: string; token: string }> {
  const token = randomToken(32)
  const id = newId('tok')
  await tx.insert(signingTokens).values({
    id,
    envelopeId: input.envelopeId,
    recipientId: input.recipientId,
    tokenHash: hashToken(token),
    purpose: input.purpose ?? 'sign',
    createdAt: deps.clock(),
    expiresAt: input.expiresAt,
  })
  return { id, token }
}

/** Revoke every live token of one recipient (email correction). */
export async function revokeRecipientTokens(deps: Pick<Deps, 'clock'>, tx: Db | Tx, recipientId: string): Promise<void> {
  await tx
    .update(signingTokens)
    .set({ revokedAt: deps.clock() })
    .where(and(eq(signingTokens.recipientId, recipientId), isNull(signingTokens.revokedAt)))
}
