import { newId, type WorkspaceRole, type WorkspaceSummary } from '@quillsign/core'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { apiKeys } from '../apikeys/schema'
import { sessions } from '../auth/schema'
import { memberships, workspaces } from './schema'

// Workspaces + memberships (docs/ARCHITECTURE.md §3.2, §10.3). No Hono types here.

export type WorkspaceNeed = 'read' | 'write' | 'admin'

const NEED_ROLES: Record<WorkspaceNeed, readonly WorkspaceRole[]> = {
  read: ['owner', 'admin', 'member', 'viewer'],
  write: ['owner', 'admin', 'member'],
  admin: ['owner', 'admin'],
}

export function roleSatisfies(role: WorkspaceRole, need: WorkspaceNeed): boolean {
  return NEED_ROLES[need].includes(role)
}

/** The personal workspace name shown in the switcher, e.g. "Dana's workspace". */
export function personalWorkspaceName(userName: string): string {
  const first = userName.trim().split(/\s+/)[0] || userName.trim()
  const owner = first.endsWith('s') ? `${first}'` : `${first}'s`
  return `${owner} workspace`.slice(0, 80)
}

/** Create a workspace with `userId` as owner. Runs in the caller's transaction when given one. */
export async function createWorkspace(
  db: Db | Tx,
  input: { userId: string; name: string; kind: 'personal' | 'team'; now: Date },
): Promise<WorkspaceSummary> {
  const id = newId('ws')
  await db.insert(workspaces).values({
    id,
    name: input.name,
    kind: input.kind,
    createdBy: input.userId,
    createdAt: input.now,
    updatedAt: input.now,
  })
  await db.insert(memberships).values({
    id: newId('mem'),
    workspaceId: id,
    userId: input.userId,
    role: 'owner',
    createdAt: input.now,
  })
  return { id, name: input.name, kind: input.kind, role: 'owner' }
}

/** Every workspace the user belongs to: personal first, then by creation time. */
export async function listWorkspacesForUser(db: Db | Tx, userId: string): Promise<WorkspaceSummary[]> {
  const rows = await db
    .select({ id: workspaces.id, name: workspaces.name, kind: workspaces.kind, role: memberships.role, createdAt: workspaces.createdAt })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(workspaces.createdAt), asc(workspaces.id))
  const items = rows.map(({ id, name, kind, role }) => ({ id, name, kind, role }))
  return [...items.filter((w) => w.kind === 'personal'), ...items.filter((w) => w.kind !== 'personal')]
}

/** The user's role in a workspace, or null when they are not a member. */
export async function getMembershipRole(db: Db | Tx, userId: string, workspaceId: string): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, workspaceId)))
    .limit(1)
  return row?.role ?? null
}

/** The workspace a session falls back to: the personal one, else the oldest membership. */
export async function defaultWorkspaceFor(db: Db | Tx, userId: string): Promise<WorkspaceSummary | null> {
  const list = await listWorkspacesForUser(db, userId)
  return list[0] ?? null
}

// ---- membership writes (used by the ee teams feature through plugin-api; callers do authz + entitlement checks) ----

/** Add `userId` to a workspace with `role`. Throws 409 conflict when already a member. */
export async function addMembership(
  db: Db | Tx,
  input: { workspaceId: string; userId: string; role: WorkspaceRole; now: Date },
): Promise<void> {
  if (await getMembershipRole(db, input.userId, input.workspaceId)) {
    throw new AppError('conflict', 'This person is already a member of the workspace.')
  }
  await db.insert(memberships).values({ id: newId('mem'), workspaceId: input.workspaceId, userId: input.userId, role: input.role, createdAt: input.now })
}

/** Change a member's role. Returns false when they are not a member. */
export async function setMembershipRole(db: Db | Tx, input: { workspaceId: string; userId: string; role: WorkspaceRole }): Promise<boolean> {
  const res = await db
    .update(memberships)
    .set({ role: input.role })
    .where(and(eq(memberships.workspaceId, input.workspaceId), eq(memberships.userId, input.userId)))
    .returning({ id: memberships.id })
  return res.length > 0
}

/** What removing a member took away besides the membership itself (for the caller's audit events). */
export interface RemovedMembership {
  /** The member's API keys bound to the workspace, revoked now. */
  revokedApiKeys: { id: string; name: string; prefix: string }[]
  /** Their sessions whose active workspace was this one, now pointed at `fallbackWorkspaceId`. */
  movedSessions: number
  /** The personal workspace (else oldest membership) those sessions fall back to; null when none is left. */
  fallbackWorkspaceId: string | null
}

/**
 * Remove a member and everything that gave them access to the workspace (task #191): their API keys bound
 * to it are revoked (not just inert, so re-adding the person later does not revive them), and sessions that
 * had it active switch to their personal workspace. Returns null when they are not a member.
 * Run it inside the caller's transaction so the three writes commit together.
 */
export async function removeMembership(db: Db | Tx, input: { workspaceId: string; userId: string; now: Date }): Promise<RemovedMembership | null> {
  const res = await db
    .delete(memberships)
    .where(and(eq(memberships.workspaceId, input.workspaceId), eq(memberships.userId, input.userId)))
    .returning({ id: memberships.id })
  if (res.length === 0) return null

  const revokedApiKeys = await db
    .update(apiKeys)
    .set({ revokedAt: input.now })
    .where(and(eq(apiKeys.workspaceId, input.workspaceId), eq(apiKeys.createdBy, input.userId), isNull(apiKeys.revokedAt)))
    .returning({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix })

  // With no workspace left the sessions stay put; resolveSession then refuses them.
  const fallback = await defaultWorkspaceFor(db, input.userId)
  const moved = fallback
    ? await db
        .update(sessions)
        .set({ activeWorkspaceId: fallback.id })
        .where(and(eq(sessions.userId, input.userId), eq(sessions.activeWorkspaceId, input.workspaceId)))
        .returning({ id: sessions.id })
    : []
  return { revokedApiKeys, movedSessions: moved.length, fallbackWorkspaceId: fallback?.id ?? null }
}

/** Rename a workspace. */
export async function renameWorkspace(db: Db | Tx, input: { workspaceId: string; name: string; now: Date }): Promise<void> {
  await db.update(workspaces).set({ name: input.name, updatedAt: input.now }).where(eq(workspaces.id, input.workspaceId))
}
