import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { AuthContext, Deps } from '../../platform/context'
import { verifyPassword } from '../../platform/crypto'
import { AppError, validationFailed } from '../../platform/errors'
import { recordOrgEvent } from '../../platform/org-audit'
import { apiKeys } from '../apikeys/schema'
import { recordEvent, runInTx, SYSTEM_ACTOR, type RequestMeta } from '../audit/service'
import { emailVerificationTokens, passwordResetTokens, sessions, users } from '../auth/schema'
import { getEnvelopeRow } from '../envelopes/load'
import { deleteEnvelope, voidEnvelope } from '../envelopes/service'
import { deleteTemplate } from '../templates/service'
import { templates } from '../templates/schema'
import { webhookEndpoints } from '../webhooks/schema'
import { memberships } from '../workspaces/schema'
import { planAccountDeletion, type DeletionPlan } from './plan'

// Account deletion (task #113, decision community:privacy-rights). The user row is never removed: envelopes,
// workspaces and templates reference it, and other parties rely on completed envelopes. Instead it is
// anonymized ("Deleted user", an unusable address on the reserved .invalid TLD, no password) and marked
// deleted_at. Audit trails are append-only: each kept envelope gets a user.deleted event; earlier events keep
// the names they recorded, which is the evidence the other parties are entitled to.

export const DELETED_USER_NAME = 'Deleted user'
export const VOID_REASON = 'The sender closed their Quillsign account.'

export const deletedEmailFor = (userId: string) => `deleted-${userId.toLowerCase()}@deleted.invalid`

/** Re-authentication: the typed email must be the account's, and the password must match. */
async function assertReauthenticated(deps: Pick<Deps, 'db'>, userId: string, input: { email: string; password: string }) {
  const [user] = await deps.db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!user || user.deletedAt) throw new AppError('unauthenticated', 'Please sign in to continue.')
  if (input.email.trim().toLowerCase() !== user.email) {
    throw validationFailed([{ path: 'email', message: 'This is not your account’s email address.' }], 'Type your account’s email address to confirm.')
  }
  if (!(await verifyPassword(input.password, user.passwordHash))) {
    throw validationFailed([{ path: 'password', message: 'Your password is incorrect.' }], 'Your password is incorrect.')
  }
  return user
}

function assertDeletable(plan: DeletionPlan) {
  if (plan.preview.canDelete) return
  const held = plan.preview.blockers.every((b) => b.code === 'legal_hold')
  throw new AppError(held ? 'legal_hold' : 'conflict', plan.preview.blockers.map((b) => b.message).join(' '), { blockers: plan.preview.blockers })
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && b.every((x) => a.includes(x))

/**
 * Task #217: the plan read before the destructive steps can be stale by the time they finish (a co-owner closes
 * their account or leaves, a legal hold is placed, a workspace gains or loses members, a draft is sent). The
 * final transaction holds the write gate (platform/sqlite-local.ts), so re-planning inside it serialises these
 * checks with every other write: of two co-owners deleting at once, the second sees it is now the sole owner.
 */
function assertPlanStillHolds(initial: DeletionPlan, fresh: DeletionPlan) {
  assertDeletable(fresh)
  const stale =
    !sameSet(initial.workspaceIds, fresh.workspaceIds) ||
    !sameSet(initial.soloWorkspaceIds, fresh.soloWorkspaceIds) ||
    fresh.drafts.length > 0 ||
    fresh.toVoid.length > 0
  if (stale) {
    throw new AppError('conflict', 'Your workspaces or envelopes changed while your account was being closed. Review the changes and try again.')
  }
}

export async function deleteAccount(
  deps: Deps,
  auth: AuthContext,
  meta: RequestMeta,
  input: { email: string; password: string },
): Promise<void> {
  const user = await assertReauthenticated(deps, auth.userId, input)
  const plan = await planAccountDeletion(deps, user.id)
  assertDeletable(plan)

  // 1. Envelopes nobody else could manage: void what is out for signature (signers are told), delete drafts.
  //    Each step re-reads the row: a signer may finish meanwhile, and a draft may have been sent.
  for (const env of plan.toVoid) {
    try {
      await voidEnvelope(deps, auth, meta, await getEnvelopeRow(deps.db, env.id), VOID_REASON)
    } catch (err) {
      if (!(err instanceof AppError && err.code === 'invalid_state')) throw err // already finished: it is simply kept
    }
  }
  for (const env of plan.drafts) {
    const current = await getEnvelopeRow(deps.db, env.id)
    if (current.status === 'draft') await deleteEnvelope(deps, current) // 409 legal_hold if a hold appeared since
  }
  // Templates only in workspaces that are STILL solo: one that gained a member meanwhile keeps them (and the
  // final transaction below then refuses with 409, because the plan no longer holds).
  const stillShared = plan.soloWorkspaceIds.length
    ? new Set(
        (
          await deps.db
            .select({ workspaceId: memberships.workspaceId })
            .from(memberships)
            .where(and(inArray(memberships.workspaceId, plan.soloWorkspaceIds), ne(memberships.userId, user.id)))
        ).map((m) => m.workspaceId),
      )
    : new Set<string>()
  const soloNow = plan.soloWorkspaceIds.filter((id) => !stillShared.has(id))
  if (soloNow.length) {
    const tpls = await deps.db
      .select()
      .from(templates)
      .where(and(eq(templates.createdBy, user.id), inArray(templates.workspaceId, soloNow)))
    for (const tpl of tpls) await deleteTemplate(deps, tpl)
  }

  // 2. Credentials, memberships and the profile, in one transaction, after re-validating the plan inside it.
  const now = deps.clock()
  const kept = await runInTx(deps.db, async (tx) => {
    const fresh = await planAccountDeletion(deps, user.id, tx)
    assertPlanStillHolds(plan, fresh)
    await tx.delete(sessions).where(eq(sessions.userId, user.id))
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id))
    await tx.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, user.id))
    await tx.update(apiKeys).set({ revokedAt: now }).where(and(eq(apiKeys.createdBy, user.id), isNull(apiKeys.revokedAt)))
    if (plan.soloWorkspaceIds.length) await tx.delete(webhookEndpoints).where(inArray(webhookEndpoints.workspaceId, plan.soloWorkspaceIds))
    await tx.delete(memberships).where(eq(memberships.userId, user.id))
    // ee SSO links an IdP subject to this user id; drop them so an SSO sign-in can never reach the closed account.
    // Raw SQL on purpose (same as retention/holds.ts): community code never imports ee/.
    const sso = await tx.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sso_identities'`)
    if (sso.length) await tx.run(sql`DELETE FROM sso_identities WHERE user_id = ${user.id}`)
    await tx
      .update(users)
      .set({
        name: DELETED_USER_NAME,
        email: deletedEmailFor(user.id),
        passwordHash: '!deleted',
        emailVerifiedAt: null,
        isInstanceAdmin: false,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, user.id))
    for (const envelopeId of fresh.keptIds) {
      await recordEvent(deps, tx, { envelopeId, type: 'user.deleted', actor: SYSTEM_ACTOR, meta: { ip: null, userAgent: null }, data: { userId: user.id } })
    }
    return fresh.keptIds.length
  })

  // 3. Org audit (ee): recorded per workspace, because the memberships it would fan out over are gone now.
  for (const workspaceId of plan.workspaceIds) {
    await recordOrgEvent(deps, {
      workspaceId,
      type: 'user.deleted',
      actor: { type: 'user', userId: user.id, label: `${user.name} <${user.email}>` },
      target: { type: 'user', id: user.id, label: user.name },
      subjectUserId: user.id,
      data: { envelopesKept: kept, draftsDeleted: plan.drafts.length, envelopesVoided: plan.toVoid.length },
      ip: meta.ip ?? undefined,
      userAgent: meta.userAgent ?? undefined,
    })
  }
  deps.log.info('account deleted', { userId: user.id, envelopesKept: kept, draftsDeleted: plan.drafts.length, envelopesVoided: plan.toVoid.length })
}
