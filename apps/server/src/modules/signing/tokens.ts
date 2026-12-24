import { newId, randomToken } from '@quillsign/core'
import { and, eq, isNull } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { sha256HexSync } from '../../platform/crypto'
import type { Db, Tx } from '../../platform/db'
import { signingTokens } from './schema'

// Signer link tokens (docs/ARCHITECTURE.md §5, decisions arch:signing-tokens, product:signer-security).
// 32 CSPRNG bytes, base64url (43 chars). Only sha256(token) is stored; lookup is by hash.

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function hashToken(token: string): string {
  return sha256HexSync(token)
}

export function signLink(appUrl: string, token: string): string {
  return `${appUrl}/sign/${token}`
}

/** Issue a new token for a recipient; returns the raw token (only ever placed in the mail link). */
export async function issueSigningToken(
  deps: Pick<Deps, 'clock'>,
  tx: Db | Tx,
  input: { envelopeId: string; recipientId: string; expiresAt: Date },
): Promise<string> {
  const token = randomToken(32)
  await tx.insert(signingTokens).values({
    id: newId('tok'),
    envelopeId: input.envelopeId,
    recipientId: input.recipientId,
    tokenHash: hashToken(token),
    purpose: 'sign',
    createdAt: deps.clock(),
    expiresAt: input.expiresAt,
  })
  return token
}

/** Revoke every live token of one recipient (email correction). */
export async function revokeRecipientTokens(deps: Pick<Deps, 'clock'>, tx: Db | Tx, recipientId: string): Promise<void> {
  await tx
    .update(signingTokens)
    .set({ revokedAt: deps.clock() })
    .where(and(eq(signingTokens.recipientId, recipientId), isNull(signingTokens.revokedAt)))
}
