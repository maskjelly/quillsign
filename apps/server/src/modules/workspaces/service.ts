import { newId, type WorkspaceRole, type WorkspaceSummary } from '@quillsign/core'
import { and, asc, eq } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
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

/** Remove a member. Sessions pointing at the workspace fall back to the personal one (auth resolveSession). */
export async function removeMembership(db: Db | Tx, input: { workspaceId: string; userId: string }): Promise<boolean> {
  const res = await db
    .delete(memberships)
    .where(and(eq(memberships.workspaceId, input.workspaceId), eq(memberships.userId, input.userId)))
    .returning({ id: memberships.id })
  return res.length > 0
}

/** Rename a workspace. */
export async function renameWorkspace(db: Db | Tx, input: { workspaceId: string; name: string; now: Date }): Promise<void> {
  await db.update(workspaces).set({ name: input.name, updatedAt: input.now }).where(eq(workspaces.id, input.workspaceId))
}
