import type { AccountDeletionBlocker, AccountDeletionPreview } from '@quillsign/core'
import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { users } from '../auth/schema'
import { envelopes } from '../envelopes/schema'
import type { EnvelopeRow } from '../envelopes/load'
import { legalHoldsFor } from '../retention/service'
import { memberships, workspaces } from '../workspaces/schema'

// What closing an account does (task #113, decision community:privacy-rights). Shared by the preview
// (GET /api/account/deletion) and the deletion itself, so both always agree.
//
// "Solo" workspaces are the ones nobody else belongs to (the personal workspace, a team workspace left with
// only this user): nobody could manage their envelopes afterwards, so drafts there are deleted and envelopes
// out for signature are voided. In workspaces shared with others, everything the user sent stays with the team.

export interface DeletionPlan {
  preview: AccountDeletionPreview
  /** Workspaces the user belongs to (memberships are removed; org audit events go to each). */
  workspaceIds: string[]
  soloWorkspaceIds: string[]
  drafts: EnvelopeRow[]
  toVoid: EnvelopeRow[]
  /** Non-draft envelopes the user created that stay (after voiding): they get a user.deleted audit event. */
  keptIds: string[]
}

/** `db` may be a write transaction: deleteAccount re-plans inside its final transaction (task #217). */
export async function planAccountDeletion(deps: Pick<Deps, 'db' | 'hooks'>, userId: string, db: Db | Tx = deps.db): Promise<DeletionPlan> {
  const mine = await db
    .select({ id: workspaces.id, name: workspaces.name, kind: workspaces.kind, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
  const workspaceIds = mine.map((w) => w.id)
  const others = workspaceIds.length
    ? await db
        .select({ workspaceId: memberships.workspaceId, role: memberships.role })
        .from(memberships)
        .where(and(inArray(memberships.workspaceId, workspaceIds), ne(memberships.userId, userId)))
    : []

  const blockers: AccountDeletionBlocker[] = []
  const soloWorkspaceIds: string[] = []
  for (const ws of mine) {
    const rest = others.filter((o) => o.workspaceId === ws.id)
    if (rest.length === 0) {
      soloWorkspaceIds.push(ws.id)
      continue
    }
    if (ws.role === 'owner' && !rest.some((o) => o.role === 'owner')) {
      blockers.push({
        code: 'sole_owner',
        workspaceId: ws.id,
        workspaceName: ws.name,
        message: `You are the only owner of ${ws.name}. Make another member an owner, or remove the other members, before you delete your account.`,
      })
    }
  }

  const sent = await db.select().from(envelopes).where(eq(envelopes.createdBy, userId))
  const holds = await legalHoldsFor(deps, db, sent.map((e) => e.id))
  if (holds.size > 0) {
    blockers.push({
      code: 'legal_hold',
      count: holds.size,
      message:
        holds.size === 1
          ? 'An envelope you sent is under legal hold. A workspace administrator must release the hold before you can delete your account.'
          : `${holds.size} envelopes you sent are under legal hold. A workspace administrator must release the holds before you can delete your account.`,
    })
  }

  const [me] = await db.select({ isInstanceAdmin: users.isInstanceAdmin }).from(users).where(eq(users.id, userId)).limit(1)
  if (me?.isInstanceAdmin) {
    const otherAdmins = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isInstanceAdmin, true), ne(users.id, userId), isNull(users.deletedAt)))
      .limit(1)
    if (otherAdmins.length === 0) {
      blockers.push({
        code: 'last_instance_admin',
        message: 'You are the only administrator of this Quillsign instance. Make someone else an administrator first.',
      })
    }
  }

  const solo = new Set(soloWorkspaceIds)
  const drafts = sent.filter((e) => e.status === 'draft' && solo.has(e.workspaceId))
  const toVoid = sent.filter((e) => e.status === 'sent' && solo.has(e.workspaceId))
  const keptIds = sent.filter((e) => e.status !== 'draft').map((e) => e.id)

  return {
    preview: {
      canDelete: blockers.length === 0,
      blockers,
      draftsToDelete: drafts.length,
      envelopesToVoid: toVoid.length,
      envelopesKept: keptIds.length,
      workspacesToLeave: mine.filter((w) => w.kind === 'team' && !solo.has(w.id)).length,
    },
    workspaceIds,
    soloWorkspaceIds,
    drafts,
    toVoid,
    keptIds,
  }
}
