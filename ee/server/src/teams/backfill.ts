import { memberships, users, type Deps } from '@quillsign/server/plugin-api'
import { and, asc, inArray, isNotNull } from 'drizzle-orm'
import { teamAuditEvents, teamMemberRemovals } from './schema'

// Removals made before #209 have no team_member_removals row, so SSO JIT would re-admit those people (#226).
// Rebuild the outstanding ones from the hash-chained team audit log: per workspace and user, replay the events
// that change "explicitly removed" in seq order (team.member_removed sets it; team.invitation_accepted, the
// authorized re-admission, and team.member_left, which needs a membership, clear it). A removal still standing
// at the end is recorded unless the user is a member again today. Idempotent: existing rows are never touched.
const RELEVANT = ['team.member_removed', 'team.invitation_accepted', 'team.member_left'] as const

export async function backfillTeamMemberRemovals(deps: Pick<Deps, 'db' | 'log'>): Promise<{ inserted: number }> {
  const events = await deps.db
    .select({
      workspaceId: teamAuditEvents.workspaceId,
      userId: teamAuditEvents.targetUserId,
      type: teamAuditEvents.type,
      actorUserId: teamAuditEvents.actorUserId,
      createdAt: teamAuditEvents.createdAt,
    })
    .from(teamAuditEvents)
    .where(and(inArray(teamAuditEvents.type, [...RELEVANT]), isNotNull(teamAuditEvents.targetUserId)))
    .orderBy(asc(teamAuditEvents.workspaceId), asc(teamAuditEvents.seq))
  if (events.length === 0) return { inserted: 0 }

  const last = new Map<string, (typeof events)[number]>()
  for (const e of events) last.set(`${e.workspaceId}\u0000${e.userId}`, e)
  const pending = [...last.values()].filter((e) => e.type === 'team.member_removed')
  if (pending.length === 0) return { inserted: 0 }

  const members = new Set((await deps.db.select({ w: memberships.workspaceId, u: memberships.userId }).from(memberships)).map((m) => `${m.w}\u0000${m.u}`))
  const existingUsers = new Set((await deps.db.select({ id: users.id }).from(users)).map((u) => u.id))
  const rows = pending
    .filter((e) => !members.has(`${e.workspaceId}\u0000${e.userId}`) && existingUsers.has(e.userId!))
    .map((e) => ({
      workspaceId: e.workspaceId,
      userId: e.userId!,
      removedBy: e.actorUserId && existingUsers.has(e.actorUserId) ? e.actorUserId : null,
      removedAt: e.createdAt,
    }))
  if (rows.length === 0) return { inserted: 0 }

  // Batched (#240): one statement per BATCH rows, all in one transaction, so a large history neither exceeds
  // SQLite's variable limit nor leaves a partial backfill behind.
  const inserted = await deps.db.transaction(async (tx) => {
    let n = 0
    for (let i = 0; i < rows.length; i += BACKFILL_BATCH) {
      const batch = rows.slice(i, i + BACKFILL_BATCH)
      n += (await tx.insert(teamMemberRemovals).values(batch).onConflictDoNothing().returning({ userId: teamMemberRemovals.userId })).length
    }
    return n
  })
  if (inserted > 0) deps.log.info('backfilled team member removals from the team audit log', { inserted })
  return { inserted }
}

export const BACKFILL_BATCH = 200

// Databases whose removal backfill has not succeeded (#240). Keyed by the db handle, like the bulk-send hold.
const held = new WeakSet<object>()

/** While held, SSO JIT provisioning admits nobody new: a missing removal row could re-admit a removed person. */
export function holdSsoJit(deps: Pick<Deps, 'db'>, hold: boolean): void {
  if (hold) held.add(deps.db)
  else held.delete(deps.db)
}

export function isSsoJitHeld(deps: Pick<Deps, 'db'>): boolean {
  return held.has(deps.db)
}

/**
 * Startup backfill, fail closed (#240, same pattern as prepareBulkSend for #231): one retry, then SSO JIT
 * provisioning is held (JIT logins answer not_provisioned) until a later run (next boot) succeeds. Startup and
 * logins of existing members continue.
 */
export async function prepareTeamRemovalBackfill(
  deps: Pick<Deps, 'db' | 'log'>,
  backfill: typeof backfillTeamMemberRemovals = backfillTeamMemberRemovals,
): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await backfill(deps)
      holdSsoJit(deps, false)
      return true
    } catch (err) {
      deps.log.error('team member removal backfill failed', { err: String(err), attempt })
    }
  }
  holdSsoJit(deps, true)
  deps.log.error('SSO automatic provisioning is disabled until the team member removal backfill succeeds (JIT logins are refused)')
  return false
}
