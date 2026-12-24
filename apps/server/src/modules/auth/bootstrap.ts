import { randomToken } from '@quillsign/core'
import { and, eq, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { timingSafeEqual } from '../../platform/crypto'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { users } from './schema'

// First instance administrator on self-host (security task #94). Signing up never grants admin by itself:
// the operator proves control of the server with a setup token, either ADMIN_BOOTSTRAP_TOKEN from env or a
// one-time token generated at boot and written to the server log while the instance has no administrator.
// The token is redeemed at signup (`adminBootstrapToken`) or by a signed-in user (POST /api/auth/admin-bootstrap).
// Cloud mode has no instance administrators.

type BootstrapDeps = Pick<Deps, 'db' | 'config' | 'log'>

/** Boot-generated tokens, one per app instance (keyed by Deps.db so test apps never share one). */
const generated = new WeakMap<object, string>()

export async function hasInstanceAdmin(db: Db | Tx): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.isInstanceAdmin, true)).limit(1)
  return Boolean(row)
}

/**
 * Call once at boot. On self-host with no administrator and no ADMIN_BOOTSTRAP_TOKEN, generates a one-time
 * setup token and logs it (warn level, so it shows at every LOG_LEVEL but error). Returns the token it logged.
 */
export async function prepareAdminBootstrap(deps: BootstrapDeps): Promise<string | null> {
  if (deps.config.mode !== 'selfhost' || (await hasInstanceAdmin(deps.db))) return null
  if (deps.config.adminBootstrapToken) {
    deps.log.info('no instance administrator yet: sign up with the ADMIN_BOOTSTRAP_TOKEN setup token to become one')
    return null
  }
  const token = randomToken()
  generated.set(deps.db, token)
  deps.log.warn('no instance administrator yet: use this one-time setup token to create the first administrator', {
    setupToken: token,
    hint: 'Enter it when signing up, or POST it to /api/auth/admin-bootstrap while signed in. It changes on every restart until used.',
  })
  return token
}

function expectedToken(deps: BootstrapDeps): string | null {
  return deps.config.adminBootstrapToken ?? generated.get(deps.db) ?? null
}

/** Throws 403 forbidden unless `candidate` is the current setup token and the instance still has no administrator. */
export async function assertBootstrapAllowed(deps: BootstrapDeps, db: Db | Tx, candidate: string): Promise<void> {
  const expected = expectedToken(deps)
  const ok = deps.config.mode === 'selfhost' && expected !== null && timingSafeEqual(candidate, expected)
  if (!ok) throw new AppError('forbidden', 'This setup token is not valid.')
  if (await hasInstanceAdmin(db)) throw new AppError('forbidden', 'This instance already has an administrator.')
}

/** Mark the boot-generated token as spent (the env token is inert once an administrator exists). */
export function consumeBootstrapToken(deps: BootstrapDeps): void {
  generated.delete(deps.db)
}

/**
 * Promote a signed-in user to instance administrator with a setup token. The guarded update grants admin
 * only while no administrator exists, so two concurrent redemptions cannot both succeed.
 */
export async function redeemAdminBootstrap(deps: BootstrapDeps, userId: string, token: string): Promise<void> {
  await assertBootstrapAllowed(deps, deps.db, token)
  const promoted = await deps.db
    .update(users)
    .set({ isInstanceAdmin: true })
    .where(
      and(
        eq(users.id, userId),
        sql`not exists (select 1 from ${users} as admins where admins.is_instance_admin = 1)`,
      ),
    )
    .returning({ id: users.id })
  if (!promoted.length) throw new AppError('forbidden', 'This instance already has an administrator.')
  consumeBootstrapToken(deps)
  deps.log.info('instance administrator created', { userId })
}
