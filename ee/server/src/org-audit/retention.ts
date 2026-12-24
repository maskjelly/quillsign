import type { OrgAuditRetention, OrgAuditTrimResult, UpdateOrgAuditRetentionRequest } from '@quillsign/core'
import type { Deps } from '@quillsign/server/plugin-api'
import { and, eq, gte, gt, lte, min, sql } from 'drizzle-orm'
import { z } from 'zod'
import { orgAuditAnchors, orgAuditEvents, orgAuditHeads, orgAuditRetention } from './schema'
import { PURGE_EVENT_TYPE, appendOrgEventInTx, verifyOrgChain, withAppendRetry } from './service'

// Retention of the organization audit log itself (task #189, decision commercial:org-audit).
// Each workspace keeps events for its window (deployment default, or its own setting); the community retention
// job calls purgeExpiredOrgEvents through deps.hooks.orgAudit.purgeExpired. A purge removes a PREFIX of the chain
// (seq 1..N, never a gap) in one transaction that also moves the anchor (org_audit_anchors) and appends an
// audit_log.purged event carrying the anchor, so the retained chain still verifies from the anchor hash.

export const ORG_AUDIT_RETENTION_MIN_DAYS = 90
export const ORG_AUDIT_RETENTION_MAX_DAYS = 36500
const CLOUD_DEFAULT_DAYS = 365
const DAY_MS = 24 * 60 * 60 * 1000
/** A workspace is trimmed at most once per this interval (the cutoff must have moved this far). */
const MIN_TRIM_STEP_MS = DAY_MS

export const updateOrgAuditRetentionSchema = z
  .object({
    mode: z.enum(['default', 'days', 'forever']),
    days: z.number().int().min(ORG_AUDIT_RETENTION_MIN_DAYS).max(ORG_AUDIT_RETENTION_MAX_DAYS).optional(),
  })
  .strict()
  .refine((v) => v.mode !== 'days' || v.days !== undefined, { message: 'days is required for mode days.', path: ['days'] })
  .refine((v) => v.mode === 'days' || v.days === undefined, { message: 'days is only allowed for mode days.', path: ['days'] }) satisfies z.ZodType<UpdateOrgAuditRetentionRequest>

/**
 * Deployment default window in days (null = keep forever). ORG_AUDIT_RETENTION_DAYS overrides it: a number of
 * days (clamped to the allowed range) or 'forever'. Otherwise cloud keeps 365 days and self-hosted keeps forever.
 */
export function orgAuditDefaultDays(deps: Pick<Deps, 'config' | 'log'>, env: Record<string, string | undefined>): number | null {
  const raw = env.ORG_AUDIT_RETENTION_DAYS?.trim().toLowerCase()
  if (raw) {
    if (raw === 'forever' || raw === '0') return null
    const n = Number(raw)
    if (Number.isInteger(n) && n > 0) return Math.min(Math.max(n, ORG_AUDIT_RETENTION_MIN_DAYS), ORG_AUDIT_RETENTION_MAX_DAYS)
    deps.log.warn('ORG_AUDIT_RETENTION_DAYS ignored: expected a whole number of days or "forever"', { value: raw })
  }
  return deps.config.mode === 'cloud' ? CLOUD_DEFAULT_DAYS : null
}

type Setting = typeof orgAuditRetention.$inferSelect

function effectiveDays(setting: Setting | undefined, defaultDays: number | null): number | null {
  if (!setting || setting.mode === 'default') return defaultDays
  return setting.mode === 'forever' ? null : setting.days
}

export async function getOrgAuditRetention(deps: Pick<Deps, 'db'>, workspaceId: string, defaultDays: number | null): Promise<OrgAuditRetention> {
  const [[setting], [anchor]] = await Promise.all([
    deps.db.select().from(orgAuditRetention).where(eq(orgAuditRetention.workspaceId, workspaceId)).limit(1),
    deps.db.select().from(orgAuditAnchors).where(eq(orgAuditAnchors.workspaceId, workspaceId)).limit(1),
  ])
  return {
    mode: setting?.mode ?? 'default',
    retentionDays: effectiveDays(setting, defaultDays),
    defaultDays,
    minDays: ORG_AUDIT_RETENTION_MIN_DAYS,
    maxDays: ORG_AUDIT_RETENTION_MAX_DAYS,
    updatedAt: setting ? setting.updatedAt.toISOString() : null,
    updatedBy: setting ? { id: setting.updatedById, label: setting.updatedByLabel } : null,
    trimmedBefore: anchor ? anchor.trimmedBefore.toISOString() : null,
    trimmedThroughSeq: anchor?.throughSeq ?? 0,
  }
}

export async function setOrgAuditRetention(
  deps: Pick<Deps, 'db' | 'clock'>,
  workspaceId: string,
  actor: { id: string | null; label: string },
  input: z.output<typeof updateOrgAuditRetentionSchema>,
): Promise<void> {
  const values = { mode: input.mode, days: input.mode === 'days' ? input.days! : null, updatedAt: deps.clock(), updatedById: actor.id, updatedByLabel: actor.label }
  await deps.db
    .insert(orgAuditRetention)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({ target: orgAuditRetention.workspaceId, set: values })
}

/** Remove events older than each workspace's window. Safe to run any number of times. */
export async function purgeExpiredOrgEvents(
  deps: Deps,
  defaultDays: number | null,
  opts: { dryRun: boolean; onAppended?: (workspaceId: string) => void },
): Promise<OrgAuditTrimResult[]> {
  const now = deps.clock()
  const out: OrgAuditTrimResult[] = []
  const rows = await deps.db
    .select({ workspaceId: orgAuditHeads.workspaceId, setting: orgAuditRetention, anchor: orgAuditAnchors })
    .from(orgAuditHeads)
    .leftJoin(orgAuditRetention, eq(orgAuditRetention.workspaceId, orgAuditHeads.workspaceId))
    .leftJoin(orgAuditAnchors, eq(orgAuditAnchors.workspaceId, orgAuditHeads.workspaceId))
  for (const { workspaceId, setting, anchor } of rows) {
    const days = effectiveDays(setting ?? undefined, defaultDays)
    if (days === null) continue
    const cutoff = new Date(now.getTime() - days * DAY_MS)
    if (anchor && cutoff.getTime() - anchor.trimmedBefore.getTime() < MIN_TRIM_STEP_MS) continue
    try {
      const res = await trimWorkspace(deps, workspaceId, cutoff, days, opts.dryRun)
      if (!res) continue
      out.push(res)
      if (!opts.dryRun) opts.onAppended?.(workspaceId)
    } catch (err) {
      deps.log.error('org audit retention purge failed', { workspaceId, err })
    }
  }
  return out
}

/** Last seq to remove: everything before the first event at or after the cutoff (a prefix, never a gap). */
async function throughSeqFor(db: Deps['db'], workspaceId: string, base: number, headSeq: number, cutoff: Date): Promise<number> {
  const [first] = await db
    .select({ seq: min(orgAuditEvents.seq) })
    .from(orgAuditEvents)
    .where(and(eq(orgAuditEvents.workspaceId, workspaceId), gt(orgAuditEvents.seq, base), gte(orgAuditEvents.occurredAt, cutoff)))
  return first?.seq != null ? first.seq - 1 : headSeq
}

async function trimWorkspace(deps: Deps, workspaceId: string, cutoff: Date, days: number, dryRun: boolean): Promise<OrgAuditTrimResult | null> {
  const [[head], [anchor]] = await Promise.all([
    deps.db.select().from(orgAuditHeads).where(eq(orgAuditHeads.workspaceId, workspaceId)).limit(1),
    deps.db.select().from(orgAuditAnchors).where(eq(orgAuditAnchors.workspaceId, workspaceId)).limit(1),
  ])
  if (!head) return null
  const base = anchor?.throughSeq ?? 0
  const through = await throughSeqFor(deps.db, workspaceId, base, head.seq, cutoff)
  if (through <= base) return null
  const result = { workspaceId, events: through - base, throughSeq: through, trimmedBefore: cutoff.toISOString() }
  if (dryRun) return result

  // Never purge a chain that does not verify: that would erase the evidence of tampering.
  const status = await verifyOrgChain(deps, workspaceId)
  if (!status.valid) {
    deps.log.error('org audit retention skipped: the audit log chain does not verify', { workspaceId, brokenAtSeq: status.brokenAtSeq })
    return null
  }

  return withAppendRetry(deps, async (tx) => {
    // Re-read inside the transaction: a concurrent purge may have moved the anchor.
    const [cur] = await tx.select().from(orgAuditAnchors).where(eq(orgAuditAnchors.workspaceId, workspaceId)).limit(1)
    if ((cur?.throughSeq ?? 0) !== base) return null
    const [last] = await tx
      .select({ hash: orgAuditEvents.hash })
      .from(orgAuditEvents)
      .where(and(eq(orgAuditEvents.workspaceId, workspaceId), eq(orgAuditEvents.seq, through)))
      .limit(1)
    if (!last) return null
    await tx.delete(orgAuditEvents).where(and(eq(orgAuditEvents.workspaceId, workspaceId), lte(orgAuditEvents.seq, through)))
    const now = deps.clock()
    const anchorRow = { throughSeq: through, hash: last.hash, trimmedBefore: cutoff, updatedAt: now }
    await tx
      .insert(orgAuditAnchors)
      .values({ workspaceId, ...anchorRow, purgedTotal: through })
      .onConflictDoUpdate({ target: orgAuditAnchors.workspaceId, set: { ...anchorRow, purgedTotal: sql`${orgAuditAnchors.purgedTotal} + ${through - base}` } })
    // Always recorded (even without the entitlement today): verification needs the anchor in the chain.
    await appendOrgEventInTx(tx, deps.clock, workspaceId, {
      workspaceId,
      type: PURGE_EVENT_TYPE,
      actor: { type: 'system', userId: null, apiKeyId: null, label: 'Quillsign' },
      target: null,
      data: { throughSeq: through, throughHash: last.hash, trimmedBefore: cutoff.toISOString(), events: through - base, retentionDays: days },
      occurredAt: now,
    })
    return result
  })
}
