import type { EnvelopeRetention, EnvelopeStatus, LegalHold, WorkspaceRetention } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import type { LegalHoldInfo, RetentionRuleResult } from '../../platform/hooks'
import { entitlementsFor } from '../entitlements/index'
import { storedLegalHolds } from './holds'
import type { envelopes } from '../envelopes/schema'
import { retentionPurges, retentionWarnings } from './schema'

// Retention rules and per-envelope state (task #100, decision commercial:retention).
// The window comes from ee hooks.retention.rule() (workspace policy) or, by default, the plan's retention_days
// limit (Free: 365 days; null = keep forever). It starts when the envelope finishes.

export const DAY_MS = 86_400_000

export const FINISHED_STATUSES = ['completed', 'declined', 'voided', 'expired'] as const satisfies readonly EnvelopeStatus[]

type EnvelopeRow = typeof envelopes.$inferSelect
type RetentionDeps = Pick<Deps, 'db' | 'hooks' | 'clock' | 'config'>

export function isFinished(status: EnvelopeStatus): boolean {
  return (FINISHED_STATUSES as readonly EnvelopeStatus[]).includes(status)
}

/** When the envelope reached its final status (retention counts from here); null while draft/sent. */
export function finishedAt(env: Pick<EnvelopeRow, 'status' | 'completedAt' | 'declinedAt' | 'voidedAt' | 'expiredAt'>): Date | null {
  switch (env.status) {
    case 'completed':
      return env.completedAt
    case 'declined':
      return env.declinedAt
    case 'voided':
      return env.voidedAt
    case 'expired':
      return env.expiredAt
    default:
      return null
  }
}

/** The plan default: the retention_days limit of the workspace's plan. */
export async function planRule(deps: Pick<Deps, 'db' | 'hooks' | 'clock'>, workspaceId: string): Promise<RetentionRuleResult> {
  const ent = await entitlementsFor(deps, workspaceId)
  return { days: ent.limit('retention_days'), source: 'plan' }
}

/** The rule that applies to the workspace's finished envelopes (ee policy when present, else the plan). */
export async function retentionRuleFor(deps: Pick<Deps, 'db' | 'hooks' | 'clock'>, workspaceId: string): Promise<RetentionRuleResult> {
  const plan = await planRule(deps, workspaceId)
  if (!deps.hooks.retention) return plan
  const rule = await deps.hooks.retention.rule(workspaceId, plan)
  // Defensive: a non-integer or non-positive window from a hook never purges.
  if (rule.days !== null && !(Number.isInteger(rule.days) && rule.days >= 1)) return { days: null, source: rule.source }
  return rule
}

/**
 * Active legal holds among `envelopeIds`. Pass the transaction to read consistently. With ee loaded its hook
 * answers; without it (license lapsed, ee removed) holds already stored in `legal_holds` still count (task #190),
 * so no community delete or purge path can remove a held envelope.
 */
export async function legalHoldsFor(deps: Pick<Deps, 'hooks'>, db: Db | Tx, envelopeIds: string[]): Promise<Map<string, LegalHoldInfo>> {
  if (envelopeIds.length === 0) return new Map()
  if (!deps.hooks.retention) return storedLegalHolds(db, envelopeIds)
  return deps.hooks.retention.legalHolds(db, envelopeIds)
}

const HOLD_MESSAGE = 'This envelope is under legal hold, so it cannot be deleted. An admin must release the hold first.'

/** Throws 409 legal_hold when the envelope is under an active legal hold (blocks deletion of it or its files). */
export async function assertNotOnLegalHold(
  deps: Pick<Deps, 'hooks' | 'db'>,
  envelopeId: string,
  db: Db | Tx = deps.db,
  message: string = HOLD_MESSAGE,
): Promise<void> {
  const hold = (await legalHoldsFor(deps, db, [envelopeId])).get(envelopeId)
  if (hold) {
    throw new AppError('legal_hold', message, {
      holdId: hold.id,
      placedAt: hold.placedAt.toISOString(),
    })
  }
}

export async function workspaceRetention(deps: RetentionDeps, workspaceId: string): Promise<WorkspaceRetention> {
  const ent = await entitlementsFor(deps, workspaceId)
  const plan: RetentionRuleResult = { days: ent.limit('retention_days'), source: 'plan' }
  const rule = deps.hooks.retention ? await retentionRuleFor(deps, workspaceId) : plan
  return {
    workspaceId,
    retentionDays: rule.days,
    source: rule.source,
    planRetentionDays: plan.days,
    warningDays: deps.config.retentionWarningDays,
    canSetPolicy: ent.has('retention_policies'),
    canPlaceLegalHold: ent.has('legal_hold'),
  }
}

export function toLegalHold(h: LegalHoldInfo): LegalHold {
  return {
    id: h.id,
    envelopeId: h.envelopeId,
    reason: h.reason,
    placedAt: h.placedAt.toISOString(),
    placedBy: h.placedBy,
    releasedAt: null,
    releasedBy: null,
    releaseReason: null,
  }
}

/**
 * When the files of a finished envelope become purgeable: finish + days, but never before the date the sender
 * was told (a later warning date wins).
 */
export function purgeDueAt(finished: Date, days: number, warning: { purgeAfter: Date } | null): Date {
  const due = new Date(finished.getTime() + days * DAY_MS)
  return warning && warning.purgeAfter.getTime() > due.getTime() ? warning.purgeAfter : due
}

/** Expected purge date as the job will apply it: a sender not yet warned about this date gets warningDays first. */
function expectedPurgeAt(deps: Pick<Deps, 'clock' | 'config'>, finished: Date, days: number, warning: { purgeAfter: Date } | null): Date {
  const due = new Date(finished.getTime() + days * DAY_MS)
  const warnDays = deps.config.retentionWarningDays
  if (warnDays > 0 && (!warning || warning.purgeAfter < due)) {
    return new Date(Math.max(due.getTime(), deps.clock().getTime() + warnDays * DAY_MS))
  }
  return purgeDueAt(finished, days, warning)
}

export async function getPurge(db: Db | Tx, envelopeId: string) {
  const [row] = await db.select().from(retentionPurges).where(eq(retentionPurges.envelopeId, envelopeId)).limit(1)
  return row ?? null
}

export async function envelopeRetention(deps: RetentionDeps, env: EnvelopeRow): Promise<EnvelopeRetention> {
  const [purge, rule, holds, warningRows] = await Promise.all([
    getPurge(deps.db, env.id),
    retentionRuleFor(deps, env.workspaceId),
    legalHoldsFor(deps, deps.db, [env.id]),
    deps.db.select().from(retentionWarnings).where(eq(retentionWarnings.envelopeId, env.id)).limit(1),
  ])
  const hold = holds.get(env.id) ?? null
  const warning = warningRows[0] ?? null
  const base = {
    envelopeId: env.id,
    retentionDays: purge ? purge.retentionDays : rule.days,
    source: purge ? purge.source : rule.source,
    warnedAt: warning?.warnedAt.toISOString() ?? null,
    legalHold: hold ? toLegalHold(hold) : null,
  }
  if (purge) {
    return { ...base, state: 'purged', purgeAfter: null, purgedAt: purge.purgedAt.toISOString(), purgedFiles: purge.files }
  }
  const finished = finishedAt(env)
  const state = hold ? 'held' : !finished ? 'not_finished' : rule.days === null ? 'retained' : 'scheduled'
  const purgeAfter = state === 'scheduled' && finished && rule.days !== null ? expectedPurgeAt(deps, finished, rule.days, warning) : null
  return { ...base, state, purgeAfter: purgeAfter?.toISOString() ?? null, purgedAt: null, purgedFiles: [] }
}

/** For verify: when the envelope's files were purged (null if never). */
export async function filesPurgedAt(db: Db | Tx, envelopeId: string): Promise<Date | null> {
  const [row] = await db.select({ purgedAt: retentionPurges.purgedAt }).from(retentionPurges).where(eq(retentionPurges.envelopeId, envelopeId)).limit(1)
  return row?.purgedAt ?? null
}
