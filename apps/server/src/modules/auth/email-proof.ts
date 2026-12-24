import { randomToken } from '@quillsign/core'
import { and, eq, isNull } from 'drizzle-orm'
import { hashPassword } from '../../platform/crypto'
import type { Db, Tx } from '../../platform/db'
import { apiKeys } from '../apikeys/schema'
import { normalizeEmail } from './validation'
import { emailVerificationTokens, passwordResetTokens, sessions, users } from './schema'

/**
 * Mark a user's email address verified because they proved they control it some other way than the signup
 * confirmation link, e.g. by redeeming a team invitation that was mailed to it (task #192).
 *
 * Only verifies when `provenEmail`, normalised like signup (trim + lowercase), IS the user's current address and
 * the address is not verified yet; a different address never verifies anything. Returns true when this call
 * verified it, so the caller records an `auth.email_verified` org audit event exactly once.
 */
export async function markEmailVerifiedByProof(db: Db | Tx, input: { userId: string; provenEmail: string; now: Date }): Promise<boolean> {
  const rows = await db
    .update(users)
    .set({ emailVerifiedAt: input.now, updatedAt: input.now })
    .where(and(eq(users.id, input.userId), eq(users.email, normalizeEmail(input.provenEmail)), isNull(users.emailVerifiedAt)))
    .returning({ id: users.id })
  return rows.length > 0
}

/**
 * Take over an account whose address was never verified, for the person who just proved control of that exact
 * mailbox some other way (ee SSO: the organization's IdP asserted email_verified on a DNS-verified domain, task #204).
 * Whoever registered the address before had no proof of it, so everything they could hold is revoked: every
 * session, every API key they created, the password (replaced by an unusable random one) and any outstanding reset
 * or verification links. Then the address is marked verified.
 *
 * Guarded on the account still being unverified with exactly `provenEmail`; returns false (nothing changed) when it
 * is not, so the caller can refuse instead of linking.
 */
export async function recoverUnverifiedAccountByProof(tx: Db | Tx, input: { userId: string; provenEmail: string; now: Date }): Promise<boolean> {
  const passwordHash = await hashPassword(randomToken())
  const rows = await tx
    .update(users)
    .set({ passwordHash, emailVerifiedAt: input.now, updatedAt: input.now })
    .where(and(eq(users.id, input.userId), eq(users.email, normalizeEmail(input.provenEmail)), isNull(users.emailVerifiedAt)))
    .returning({ id: users.id })
  if (!rows.length) return false
  await tx.delete(sessions).where(eq(sessions.userId, input.userId))
  await tx.update(apiKeys).set({ revokedAt: input.now }).where(and(eq(apiKeys.createdBy, input.userId), isNull(apiKeys.revokedAt)))
  for (const table of [passwordResetTokens, emailVerificationTokens]) {
    await tx.update(table).set({ usedAt: input.now }).where(and(eq(table.userId, input.userId), isNull(table.usedAt)))
  }
  return true
}
