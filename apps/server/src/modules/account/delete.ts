import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { AuthContext, Deps } from '../../platform/context'
import { verifyPassword } from '../../platform/crypto'
import { AppError, validationFailed } from '../../platform/errors'
import { recordOrgEvent } from '../../platform/org-audit'
import { apiKeys } from '../apikeys/schema'
import { recordEvent, runInTx, SYSTEM_ACTOR, type RequestMeta } from '../audit/service'
import { emailVerificationTokens, passwordResetTokens, sessions, users } from '../auth/schema'
import { runAfterCommit, type AfterCommit } from '../envelopes/routing'
import { deleteDraftInTx, voidEnvelopeInTx } from '../envelopes/service'
import { deleteFiles } from '../files/service'
import { deleteTemplateInTx } from '../templates/service'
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
const subsetOf = (a: { id: string }[], b: { id: string }[]) => a.every((x) => b.some((y) => y.id === x.id))

/**
 * Task #217 / #230: the plan read before the final transaction can be stale by the time it runs (a co-owner closes
 * their account or leaves, a legal hold is placed, a workspace gains or loses members, a draft is sent). The final
 * transaction holds the write gate (platform/sqlite-local.ts), so re-planning inside it serialises these checks with
 * every other write: of two co-owners deleting at once, the second sees it is now the sole owner. Envelopes that
 * finished or were deleted meanwhile simply drop out; anything NEW to destroy (a draft or an envelope out for
 * signature the user was not shown) makes the plan stale.
 */
function assertPlanStillHolds(initial: DeletionPlan, fresh: DeletionPlan) {
  assertDeletable(fresh)
  const stale =
    !sameSet(initial.workspaceIds, fresh.workspaceIds) ||
    !sameSet(initial.soloWorkspaceIds, fresh.soloWorkspaceIds) ||
    !subsetOf(fresh.drafts, initial.drafts) ||
    !subsetOf(fresh.toVoid, initial.toVoid)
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

  // 1. All-or-nothing (task #230): the plan is re-validated and EVERY destructive step (voiding, deleting drafts and
  //    templates, credentials, memberships, the profile) is written in one transaction. A 409 from the re-check (or
  //    a legal hold found while deleting a draft) rolls all of it back. Signer notifications and stored-file
  //    deletion run only after commit.
  const now = deps.clock()
  const { kept, voided, draftsDeleted, afterCommit, fileIds } = await runInTx(deps.db, async (tx) => {
    const fresh = await planAccountDeletion(deps, user.id, tx)
    assertPlanStillHolds(plan, fresh)

    // Envelopes nobody else could manage: void what is out for signature, delete drafts. An envelope every signer
    // signed meanwhile is owed completion and cannot be voided: it is simply kept.
    const afterCommit: AfterCommit[] = []
    const fileIds: string[] = []
    let voided = 0
    for (const env of fresh.toVoid) {
      const tasks = await voidEnvelopeInTx(deps, tx, auth, meta, env.id, VOID_REASON)
      if (tasks) {
        voided++
        afterCommit.push(...tasks)
      }
    }
    for (const env of fresh.drafts) fileIds.push(...(await deleteDraftInTx(deps, tx, env.id))) // 409 legal_hold
    if (fresh.soloWorkspaceIds.length) {
      const tpls = await tx
        .select({ id: templates.id })
        .from(templates)
        .where(and(eq(templates.createdBy, user.id), inArray(templates.workspaceId, fresh.soloWorkspaceIds)))
      for (const tpl of tpls) fileIds.push(...(await deleteTemplateInTx(tx, tpl.id)))
    }

    await tx.delete(sessions).where(eq(sessions.userId, user.id))
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id))
    await tx.delete(emailVerificationTokens).where(eq(emailVerificationTokens.userId, user.id))
    await tx.update(apiKeys).set({ revokedAt: now }).where(and(eq(apiKeys.createdBy, user.id), isNull(apiKeys.revokedAt)))
    if (fresh.soloWorkspaceIds.length) await tx.delete(webhookEndpoints).where(inArray(webhookEndpoints.workspaceId, fresh.soloWorkspaceIds))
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
    return { kept: fresh.keptIds.length, voided, draftsDeleted: fresh.drafts.length, afterCommit, fileIds }
  })

  // 2. After commit: tell signers of voided envelopes, and remove the stored files of deleted drafts and templates.
  await runAfterCommit(afterCommit)
  await deleteFiles(deps, deps.db, fileIds)

  // 3. Org audit (ee): recorded per workspace, because the memberships it would fan out over are gone now.
  for (const workspaceId of plan.workspaceIds) {
    await recordOrgEvent(deps, {
      workspaceId,
      type: 'user.deleted',
      actor: { type: 'user', userId: user.id, label: `${user.name} <${user.email}>` },
      target: { type: 'user', id: user.id, label: user.name },
      subjectUserId: user.id,
      data: { envelopesKept: kept, draftsDeleted, envelopesVoided: voided },
      ip: meta.ip ?? undefined,
      userAgent: meta.userAgent ?? undefined,
    })
  }
  deps.log.info('account deleted', { userId: user.id, envelopesKept: kept, draftsDeleted, envelopesVoided: voided })
}
