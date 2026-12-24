import type {
  InvitationStatus,
  MemberEnvelopeAccess,
  TeamInvitation,
  TeamMember,
  TeamSeats,
  WorkspaceRole,
} from '@quillsign/core'
import {
  memberships,
  users,
  workspaces,
  type Deps,
  type EnvelopeAccess,
  type WorkspaceEntitlements,
} from '@quillsign/server/plugin-api'
import { and, asc, count, desc, eq, gt, isNull } from 'drizzle-orm'
import { DEFAULT_MEMBER_ENVELOPE_ACCESS, envelopeAccessForRole } from './policy'
import { teamInvitations, teamSettings } from './schema'

// Teams data access (task #59). No Hono types here; routes do authz, validation and transactions.

type Db = Deps['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type DbLike = Db | Tx
export type InvitationRow = typeof teamInvitations.$inferSelect

export const INVITATION_TTL_MS = 7 * 86_400_000

export async function getWorkspace(db: DbLike, workspaceId: string) {
  const [ws] = await db
    .select({ id: workspaces.id, name: workspaces.name, kind: workspaces.kind })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1)
  return ws ?? null
}

export async function listMembers(db: DbLike, workspaceId: string): Promise<TeamMember[]> {
  const rows = await db
    .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, joinedAt: memberships.createdAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, workspaceId))
    .orderBy(asc(memberships.createdAt), asc(users.email))
  return rows.map((r) => ({ ...r, joinedAt: r.joinedAt.toISOString() }))
}

export async function getMember(db: DbLike, workspaceId: string, userId: string): Promise<TeamMember | null> {
  const [r] = await db
    .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, joinedAt: memberships.createdAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
    .limit(1)
  return r ? { ...r, joinedAt: r.joinedAt.toISOString() } : null
}

export async function countOwners(db: DbLike, workspaceId: string): Promise<number> {
  const [r] = await db
    .select({ n: count() })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, 'owner')))
  return r?.n ?? 0
}

export async function findUserByEmail(db: DbLike, email: string) {
  const [u] = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.email, email)).limit(1)
  return u ?? null
}

// ---- settings ----

export async function getMemberEnvelopeAccess(db: DbLike, workspaceId: string): Promise<MemberEnvelopeAccess> {
  const [r] = await db
    .select({ v: teamSettings.memberEnvelopeAccess })
    .from(teamSettings)
    .where(eq(teamSettings.workspaceId, workspaceId))
    .limit(1)
  return r?.v ?? DEFAULT_MEMBER_ENVELOPE_ACCESS
}

export async function setMemberEnvelopeAccess(db: DbLike, workspaceId: string, value: MemberEnvelopeAccess, now: Date) {
  await db
    .insert(teamSettings)
    .values({ workspaceId, memberEnvelopeAccess: value, updatedAt: now })
    .onConflictDoUpdate({ target: teamSettings.workspaceId, set: { memberEnvelopeAccess: value, updatedAt: now } })
}

/** hooks.envelopeAccess: owners/admins full, viewers read-all, members per the workspace setting. */
export function createEnvelopeAccessHook(deps: Pick<Deps, 'db'>) {
  return async (input: { workspaceId: string; userId: string; role: WorkspaceRole }): Promise<EnvelopeAccess> => {
    if (input.role === 'owner' || input.role === 'admin') return { seeAll: true, editAll: true }
    return envelopeAccessForRole(input.role, await getMemberEnvelopeAccess(deps.db, input.workspaceId))
  }
}

// ---- invitations ----

export function invitationStatus(row: Pick<InvitationRow, 'acceptedAt' | 'revokedAt' | 'expiresAt'>, now: Date): InvitationStatus {
  if (row.acceptedAt) return 'accepted'
  if (row.revokedAt) return 'revoked'
  return row.expiresAt.getTime() <= now.getTime() ? 'expired' : 'pending'
}

const pendingWhere = (workspaceId: string, now: Date) =>
  and(
    eq(teamInvitations.workspaceId, workspaceId),
    isNull(teamInvitations.acceptedAt),
    isNull(teamInvitations.revokedAt),
    gt(teamInvitations.expiresAt, now),
  )

export async function findPendingInvitation(db: DbLike, workspaceId: string, email: string, now: Date): Promise<InvitationRow | null> {
  const [r] = await db
    .select()
    .from(teamInvitations)
    .where(and(pendingWhere(workspaceId, now), eq(teamInvitations.email, email)))
    .limit(1)
  return r ?? null
}

export async function getInvitation(db: DbLike, workspaceId: string, id: string): Promise<InvitationRow | null> {
  const [r] = await db
    .select()
    .from(teamInvitations)
    .where(and(eq(teamInvitations.workspaceId, workspaceId), eq(teamInvitations.id, id)))
    .limit(1)
  return r ?? null
}

export async function getInvitationByTokenHash(db: DbLike, tokenHash: string): Promise<InvitationRow | null> {
  const [r] = await db.select().from(teamInvitations).where(eq(teamInvitations.tokenHash, tokenHash)).limit(1)
  return r ?? null
}

/** Pending invitations first (newest first), then the 50 most recent closed ones. */
export async function listInvitations(db: DbLike, workspaceId: string, now: Date): Promise<TeamInvitation[]> {
  const rows = await db
    .select({ inv: teamInvitations, inviterName: users.name })
    .from(teamInvitations)
    .leftJoin(users, eq(users.id, teamInvitations.invitedBy))
    .where(eq(teamInvitations.workspaceId, workspaceId))
    .orderBy(desc(teamInvitations.createdAt))
    .limit(200)
  const items = rows.map((r) => toInvitation(r.inv, r.inviterName, now))
  const pending = items.filter((i) => i.status === 'pending')
  return [...pending, ...items.filter((i) => i.status !== 'pending').slice(0, 50)]
}

export function toInvitation(row: InvitationRow, inviterName: string | null, now: Date): TeamInvitation {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    status: invitationStatus(row, now),
    invitedBy: row.invitedBy ? { userId: row.invitedBy, name: inviterName ?? '' } : null,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
  }
}

// ---- seats ----

/**
 * Seat limit for the workspace. Team (cloud): the subscription's seats, minimum 2. Enterprise (cloud): its
 * seats if set, else unlimited. Self-host licenses count seats instance-wide (the licensing provider warns
 * admins when exceeded), so no per-workspace limit applies. Workspaces with `teams` by override: unlimited.
 */
export function seatLimit(ent: WorkspaceEntitlements): number | null {
  if (ent.resolved.source === 'license') return null
  const seats = ent.resolved.seats ?? null
  if (ent.plan === 'team') return Math.max(2, seats ?? 2)
  return seats
}

/** Members + pending invitations count against the seat limit. */
export async function seatUsage(db: DbLike, ent: WorkspaceEntitlements, now: Date): Promise<TeamSeats> {
  const [m] = await db.select({ n: count() }).from(memberships).where(eq(memberships.workspaceId, ent.workspaceId))
  const [p] = await db.select({ n: count() }).from(teamInvitations).where(pendingWhere(ent.workspaceId, now))
  const members = m?.n ?? 0
  const pendingInvitations = p?.n ?? 0
  return { used: members + pendingInvitations, members, pendingInvitations, limit: seatLimit(ent) }
}
