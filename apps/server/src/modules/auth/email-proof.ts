import { and, eq, isNull } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db'
import { normalizeEmail } from './validation'
import { users } from './schema'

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
