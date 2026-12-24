import { newId, type LegalHold, type LegalHoldListItem, type RetentionPolicy, type UpdateRetentionPolicyRequest } from '@quillsign/core'
import {
  AppError,
  entitlementsFor,
  envelopes,
  filesPurgedAt,
  recordEvent,
  recordOrgEvent,
  runInTx,
  type Deps,
  type LegalHoldInfo,
  type OrgEventActor,
  type RequestMeta,
  type RetentionHooks,
  type RetentionRuleResult,
} from '@quillsign/server/plugin-api'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { legalHolds, retentionPolicies } from './schema'

// ee retention policies + legal hold (task #100, decision commercial:retention). The community retention job
// (apps/server/src/modules/retention) does the purging; this module decides the window and the holds through
// deps.hooks.retention, and records changes in the envelope audit trail and the org audit log.

type Db = Deps['db']
type DbOrTx = Parameters<RetentionHooks['legalHolds']>[0]
type PolicyRow = typeof retentionPolicies.$inferSelect
type HoldRow = typeof legalHolds.$inferSelect

/** Who did it: a user (or API key acting as its creator). */
export interface Actor {
  userId: string
  label: string
  org: OrgEventActor
  envelope: { type: 'user' | 'api_key'; id: string; label: string }
}

/** The newest policy version, or null when none was set or the last change restored the plan default. */
export async function currentPolicy(db: Db, workspaceId: string): Promise<PolicyRow | null> {
  const row = await latestPolicyRow(db, workspaceId)
  return row && row.mode !== 'plan' ? row : null
}

async function latestPolicyRow(db: Db, workspaceId: string): Promise<PolicyRow | null> {
  const [row] = await db
    .select()
    .from(retentionPolicies)
    .where(eq(retentionPolicies.workspaceId, workspaceId))
    .orderBy(desc(retentionPolicies.createdAt), desc(retentionPolicies.id))
    .limit(1)
  return row ?? null
}

export async function policyHistory(db: Db, workspaceId: string, limit = 50): Promise<PolicyRow[]> {
  return db
    .select()
    .from(retentionPolicies)
    .where(eq(retentionPolicies.workspaceId, workspaceId))
    .orderBy(desc(retentionPolicies.createdAt), desc(retentionPolicies.id))
    .limit(limit)
}

export function toPolicy(row: PolicyRow): RetentionPolicy {
  return {
    id: row.id,
    mode: row.mode,
    days: row.days,
    createdAt: row.createdAt.toISOString(),
    createdBy: { id: row.createdById, label: row.createdByLabel },
  }
}

/**
 * The window a policy sets, within what the plan allows: a policy can shorten the plan's retention, never
 * lengthen it (a plan limit of null = unlimited, so any policy applies).
 */
export function applyPolicy(plan: RetentionRuleResult, policy: Pick<PolicyRow, 'mode' | 'days'> | null): RetentionRuleResult {
  if (!policy || policy.mode === 'plan') return plan
  const days = policy.mode === 'forever' ? null : policy.days
  if (policy.mode === 'days' && (days === null || !Number.isInteger(days) || days < 1)) return plan
  if (plan.days !== null && (days === null || days > plan.days)) return plan
  return { days, source: 'policy' }
}

export function createRetentionHook(deps: Deps): RetentionHooks {
  return {
    async rule(workspaceId, plan) {
      const ent = await entitlementsFor(deps, workspaceId)
      // A workspace that lost the entitlement falls back to the plan default (its policy rows stay for later).
      if (!ent.has('retention_policies')) return plan
      return applyPolicy(plan, await currentPolicy(deps.db, workspaceId))
    },
    // Holds apply whatever the current entitlement: losing the plan must never release a legal hold.
    async legalHolds(db, envelopeIds) {
      const out = new Map<string, LegalHoldInfo>()
      if (envelopeIds.length === 0) return out
      const rows = await activeHolds(db, envelopeIds)
      for (const r of rows) {
        out.set(r.envelopeId, { id: r.id, envelopeId: r.envelopeId, reason: r.reason, placedAt: r.placedAt, placedBy: { id: r.placedById, label: r.placedByLabel } })
      }
      return out
    },
  }
}

async function activeHolds(db: DbOrTx, envelopeIds: string[]): Promise<HoldRow[]> {
  const out: HoldRow[] = []
  // Chunked: keeps the IN list well under SQLite's bound-parameter limit.
  for (let i = 0; i < envelopeIds.length; i += 500) {
    const chunk = envelopeIds.slice(i, i + 500)
    out.push(...(await db.select().from(legalHolds).where(and(inArray(legalHolds.envelopeId, chunk), isNull(legalHolds.releasedAt)))))
  }
  return out
}

export async function setPolicy(deps: Deps, workspaceId: string, actor: Actor, meta: RequestMeta, input: UpdateRetentionPolicyRequest): Promise<PolicyRow> {
  const latest = await latestPolicyRow(deps.db, workspaceId)
  const before = latest && latest.mode !== 'plan' ? latest : null
  // Versions are ordered by created_at: keep it strictly increasing even within one millisecond.
  const now = deps.clock().getTime()
  const row: PolicyRow = {
    id: newId('rpl'),
    workspaceId,
    mode: input.mode,
    days: input.mode === 'days' ? (input.days ?? null) : null,
    createdAt: new Date(latest ? Math.max(now, latest.createdAt.getTime() + 1) : now),
    createdById: actor.userId,
    createdByLabel: actor.label,
  }
  await deps.db.insert(retentionPolicies).values(row)
  await recordOrgEvent(deps, {
    workspaceId,
    type: 'retention.policy_updated',
    actor: actor.org,
    target: { type: 'workspace', id: workspaceId },
    data: { mode: row.mode, days: row.days, previous: before ? { mode: before.mode, days: before.days } : { mode: 'plan', days: null } },
    ip: meta.ip,
    userAgent: meta.userAgent,
  })
  return row
}

export function toLegalHold(r: HoldRow): LegalHold {
  return {
    id: r.id,
    envelopeId: r.envelopeId,
    reason: r.reason,
    placedAt: r.placedAt.toISOString(),
    placedBy: { id: r.placedById, label: r.placedByLabel },
    releasedAt: r.releasedAt?.toISOString() ?? null,
    releasedBy: r.releasedAt ? { id: r.releasedById, label: r.releasedByLabel ?? '' } : null,
    releaseReason: r.releaseReason,
  }
}

export async function placeHold(
  deps: Deps,
  env: { id: string; workspaceId: string; title: string },
  actor: Actor,
  meta: RequestMeta,
  reason: string,
): Promise<HoldRow> {
  // Envelope and purge state are re-read inside the same write transaction as the insert (task #216): the purge job
  // checks holds and records the purge under the write lock too, so exactly one of them wins.
  const row = await runInTx(deps.db, async (tx) => {
    const [current] = await tx.select({ id: envelopes.id }).from(envelopes).where(eq(envelopes.id, env.id)).limit(1)
    if (!current) throw new AppError('not_found', 'Envelope not found.')
    if ((await filesPurgedAt(tx, env.id)) !== null) {
      throw new AppError('invalid_state', "This envelope's files were already deleted under the retention policy, so there is nothing left to hold.")
    }
    const [active] = await activeHolds(tx, [env.id])
    if (active) throw new AppError('conflict', 'This envelope is already on legal hold.', { holdId: active.id })
    const hold: HoldRow = {
      id: newId('lgh'),
      workspaceId: env.workspaceId,
      envelopeId: env.id,
      reason,
      placedAt: deps.clock(),
      placedById: actor.userId,
      placedByLabel: actor.label,
      releasedAt: null,
      releasedById: null,
      releasedByLabel: null,
      releaseReason: null,
    }
    await tx.insert(legalHolds).values(hold)
    await recordEvent(deps, tx, { envelopeId: env.id, type: 'envelope.legal_hold_placed', actor: actor.envelope, meta, data: { holdId: hold.id, reason } })
    return hold
  })
  await recordOrgEvent(deps, {
    workspaceId: env.workspaceId,
    type: 'legal_hold.applied',
    actor: actor.org,
    target: { type: 'envelope', id: env.id, label: env.title },
    data: { holdId: row.id, reason },
    ip: meta.ip,
    userAgent: meta.userAgent,
  })
  return row
}

export async function releaseHold(
  deps: Deps,
  env: { id: string; workspaceId: string; title: string },
  actor: Actor,
  meta: RequestMeta,
  reason: string | null,
): Promise<HoldRow> {
  const row = await runInTx(deps.db, async (tx) => {
    const [active] = await activeHolds(tx, [env.id])
    if (!active) throw new AppError('not_found', 'This envelope is not on legal hold.')
    const releasedAt = deps.clock()
    await tx
      .update(legalHolds)
      .set({ releasedAt, releasedById: actor.userId, releasedByLabel: actor.label, releaseReason: reason })
      .where(and(eq(legalHolds.id, active.id), isNull(legalHolds.releasedAt)))
    await recordEvent(deps, tx, {
      envelopeId: env.id,
      type: 'envelope.legal_hold_released',
      actor: actor.envelope,
      meta,
      data: { holdId: active.id, ...(reason ? { reason } : {}) },
    })
    return { ...active, releasedAt, releasedById: actor.userId, releasedByLabel: actor.label, releaseReason: reason }
  })
  await recordOrgEvent(deps, {
    workspaceId: env.workspaceId,
    type: 'legal_hold.released',
    actor: actor.org,
    target: { type: 'envelope', id: env.id, label: env.title },
    data: { holdId: row.id, ...(reason ? { reason } : {}) },
    ip: meta.ip,
    userAgent: meta.userAgent,
  })
  return row
}

/** Holds of a workspace (active only, or every hold ever), newest first, with envelope titles. */
export async function listHolds(db: Db, workspaceId: string, opts: { includeReleased: boolean; limit: number }): Promise<LegalHoldListItem[]> {
  const where = opts.includeReleased
    ? eq(legalHolds.workspaceId, workspaceId)
    : and(eq(legalHolds.workspaceId, workspaceId), isNull(legalHolds.releasedAt))
  const rows = await db
    .select({ hold: legalHolds, title: envelopes.title })
    .from(legalHolds)
    .leftJoin(envelopes, eq(envelopes.id, legalHolds.envelopeId))
    .where(where)
    .orderBy(desc(legalHolds.placedAt), desc(legalHolds.id))
    .limit(opts.limit)
  return rows.map((r) => ({ ...toLegalHold(r.hold), envelopeTitle: r.title ?? '' }))
}

/** History of holds for one envelope (newest first). */
export async function holdsForEnvelope(db: Db, envelopeId: string): Promise<LegalHold[]> {
  const rows = await db.select().from(legalHolds).where(eq(legalHolds.envelopeId, envelopeId)).orderBy(desc(legalHolds.placedAt), desc(legalHolds.id))
  return rows.map(toLegalHold)
}
