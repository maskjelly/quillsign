import { newId, randomToken, type WorkspaceRole } from '@quillsign/core'
import type { Deps } from '../platform/context'
import { sha256HexSync } from '../platform/crypto'
import { sessions, users } from '../modules/auth/schema'
import { memberships, workspaces } from '../modules/workspaces/schema'

// Direct DB seeding for tests that need a signed-in user without going through the auth HTTP flow
// (added by commercial-ee for entitlements/api-keys/ee tests). Returns headers ready for app.request.

export interface SeededUser {
  userId: string
  email: string
  workspaceId: string
  sessionToken: string
  csrfToken: string
  /** Cookie + CSRF headers for a session-authenticated request. */
  headers(extra?: Record<string, string>): Record<string, string>
}

export async function seedUser(
  deps: Pick<Deps, 'db' | 'clock'>,
  opts: { email?: string; name?: string; isInstanceAdmin?: boolean; role?: WorkspaceRole; workspaceId?: string } = {},
): Promise<SeededUser> {
  const now = deps.clock()
  const userId = newId('usr')
  const email = opts.email ?? `${userId}@example.com`
  await deps.db.insert(users).values({
    id: userId,
    email,
    name: opts.name ?? 'Test User',
    passwordHash: 'scrypt$32768$8$1$x$x',
    isInstanceAdmin: opts.isInstanceAdmin ?? false,
    createdAt: now,
    updatedAt: now,
  })
  let workspaceId = opts.workspaceId
  if (!workspaceId) {
    workspaceId = newId('ws')
    await deps.db.insert(workspaces).values({ id: workspaceId, name: 'Personal', kind: 'personal', createdBy: userId, createdAt: now, updatedAt: now })
  }
  await deps.db.insert(memberships).values({ id: newId('mem'), workspaceId, userId, role: opts.role ?? 'owner', createdAt: now })
  const sessionToken = randomToken()
  const csrfToken = randomToken()
  await deps.db.insert(sessions).values({
    id: sha256HexSync(sessionToken),
    userId,
    activeWorkspaceId: workspaceId,
    csrfToken,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 30 * 86_400_000),
  })
  return {
    userId,
    email,
    workspaceId,
    sessionToken,
    csrfToken,
    headers: (extra = {}) => ({ cookie: `qs_session=${sessionToken}`, 'x-csrf-token': csrfToken, ...extra }),
  }
}
