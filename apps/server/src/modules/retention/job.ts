import type { JsonValue, PurgedFile, RetentionRunReport } from '@quillsign/core'
import { and, asc, eq, inArray, isNull, lte, notExists, or, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Job } from '../../platform/jobs'
import type { RetentionRuleResult } from '../../platform/hooks'
import { recordOrgEvent } from '../../platform/org-audit'
import { NO_REQUEST, recordEvent, runInTx, SYSTEM_ACTOR } from '../audit/service'
import { users } from '../auth/schema'
import { documents, envelopes, fields } from '../envelopes/schema'
import { files } from '../files/schema'
import { signatures } from '../signing/schema'
import { sendRetentionWarning, type WarningItem } from './mail'
import { retentionPurges, retentionWarnings } from './schema'
import { DAY_MS, FINISHED_STATUSES, finishedAt, legalHoldsFor, purgeDueAt, retentionRuleFor } from './service'

// The retention job (task #100, decision commercial:retention). Hourly; safe to run any number of times:
//   1. retry blob deletes of earlier purges that failed half way;
//   2. per workspace with a finite window, find finished envelopes within warningDays of their purge date;
//   3. legal hold -> skip (and forget any warning, so a fresh one goes out after the hold is released);
//   4. sender not warned about the current date -> warn (one digest mail per sender); purge waits;
//   5. due and warned (or warnings off) -> purge in one transaction: mark files purged, clear field values,
//      write the tombstone and the envelope.files_purged audit event; then delete the blobs.
// Dry run (RETENTION_DRY_RUN=1 or POST /api/retention/run {dryRun:true}) changes nothing and sends nothing.

export interface RunRetentionOptions {
  dryRun?: boolean
  /** Max envelopes warned + purged per run (the rest wait for the next run). */
  limit?: number
}

const DEFAULT_LIMIT = 200

type Candidate = {
  id: string
  workspaceId: string
  createdBy: string
  title: string
  status: (typeof envelopes.$inferSelect)['status']
  completedAt: Date | null
  declinedAt: Date | null
  voidedAt: Date | null
  expiredAt: Date | null
  warnedAt: Date | null
  purgeAfter: Date | null
}

const notPurged = () =>
  notExists(sql`(select 1 from ${retentionPurges} where ${retentionPurges.envelopeId} = ${envelopes.id})`)

/** Finished at or before `horizon` (each status has its own finish column). */
const finishedBy = (horizon: Date) =>
  or(
    and(eq(envelopes.status, 'completed'), lte(envelopes.completedAt, horizon)),
    and(eq(envelopes.status, 'declined'), lte(envelopes.declinedAt, horizon)),
    and(eq(envelopes.status, 'voided'), lte(envelopes.voidedAt, horizon)),
    and(eq(envelopes.status, 'expired'), lte(envelopes.expiredAt, horizon)),
  )

export async function runRetention(deps: Deps, opts: RunRetentionOptions = {}): Promise<RetentionRunReport> {
  const now = deps.clock()
  const dryRun = opts.dryRun ?? deps.config.retentionDryRun
  let budget = opts.limit ?? DEFAULT_LIMIT
  const warnDays = deps.config.retentionWarningDays
  const report: RetentionRunReport = { dryRun, ranAt: now.toISOString(), warned: [], purged: [], held: [], blobRetries: 0, errors: [] }

  if (!dryRun) report.blobRetries = await retryPendingBlobDeletes(deps)

  const workspaceRows = await deps.db
    .selectDistinct({ workspaceId: envelopes.workspaceId })
    .from(envelopes)
    .where(and(inArray(envelopes.status, [...FINISHED_STATUSES]), notPurged()))

  const warnings = new Map<string, (WarningItem & { workspaceId: string })[]>() // by sender user id

  for (const { workspaceId } of workspaceRows) {
    if (budget <= 0) break
    let rule: RetentionRuleResult
    try {
      rule = await retentionRuleFor(deps, workspaceId)
    } catch (err) {
      deps.log.error('retention rule failed', { workspaceId, err })
      continue
    }
    if (rule.days === null) continue
    const days = rule.days

    // Everything that is due now or enters the warning window now.
    const horizon = new Date(now.getTime() - (days - warnDays) * DAY_MS)
    const candidates: Candidate[] = await deps.db
      .select({
        id: envelopes.id,
        workspaceId: envelopes.workspaceId,
        createdBy: envelopes.createdBy,
        title: envelopes.title,
        status: envelopes.status,
        completedAt: envelopes.completedAt,
        declinedAt: envelopes.declinedAt,
        voidedAt: envelopes.voidedAt,
        expiredAt: envelopes.expiredAt,
        warnedAt: retentionWarnings.warnedAt,
        purgeAfter: retentionWarnings.purgeAfter,
      })
      .from(envelopes)
      .leftJoin(retentionWarnings, eq(retentionWarnings.envelopeId, envelopes.id))
      .where(and(eq(envelopes.workspaceId, workspaceId), finishedBy(horizon), notPurged()))
      .orderBy(asc(sql`coalesce(${envelopes.completedAt}, ${envelopes.declinedAt}, ${envelopes.voidedAt}, ${envelopes.expiredAt})`), asc(envelopes.id))
      .limit(budget)

    const holds = await legalHoldsFor(deps, deps.db, candidates.map((c) => c.id))

    for (const env of candidates) {
      const finished = finishedAt(env)
      if (!finished) continue
      const due = new Date(finished.getTime() + days * DAY_MS)
      const warning = env.purgeAfter && env.warnedAt ? { purgeAfter: env.purgeAfter, warnedAt: env.warnedAt } : null

      if (holds.has(env.id)) {
        if (now >= due) report.held.push(env.id)
        if (warning && !dryRun) await deps.db.delete(retentionWarnings).where(eq(retentionWarnings.envelopeId, env.id))
        continue
      }

      // The sender has not been told about this (or a later) date yet.
      if (warnDays > 0 && (!warning || warning.purgeAfter < due)) {
        const purgeAfter = new Date(Math.max(due.getTime(), now.getTime() + warnDays * DAY_MS))
        const list = warnings.get(env.createdBy) ?? []
        list.push({ envelopeId: env.id, workspaceId, title: env.title, purgeAfter })
        warnings.set(env.createdBy, list)
        budget--
        continue
      }

      if (now < purgeDueAt(finished, days, warning)) continue
      budget--
      if (dryRun) {
        report.purged.push({ envelopeId: env.id, workspaceId })
        continue
      }
      try {
        if (await purgeEnvelope(deps, env.id, rule)) report.purged.push({ envelopeId: env.id, workspaceId })
      } catch (err) {
        deps.log.error('retention purge failed', { envelopeId: env.id, err })
        report.errors.push({ envelopeId: env.id, message: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  await deliverWarnings(deps, warnings, report, dryRun)
  // ee: the organization audit log has its own retention window and is trimmed on the same schedule.
  if (deps.hooks.orgAudit.purgeExpired) {
    try {
      report.orgAuditTrimmed = await deps.hooks.orgAudit.purgeExpired({ dryRun })
    } catch (err) {
      deps.log.error('org audit retention failed', { err })
    }
  }
  if (report.warned.length || report.purged.length || report.held.length || report.errors.length || report.blobRetries || report.orgAuditTrimmed?.length) {
    deps.log.info('retention run', {
      dryRun,
      warned: report.warned.length,
      purged: report.purged.length,
      held: report.held.length,
      errors: report.errors.length,
      blobRetries: report.blobRetries,
      orgAuditTrimmed: report.orgAuditTrimmed?.length ?? 0,
    })
  }
  return report
}

async function deliverWarnings(
  deps: Deps,
  warnings: Map<string, (WarningItem & { workspaceId: string })[]>,
  report: RetentionRunReport,
  dryRun: boolean,
): Promise<void> {
  for (const [userId, items] of warnings) {
    const toReport = items.map((i) => ({ envelopeId: i.envelopeId, workspaceId: i.workspaceId, purgeAfter: i.purgeAfter.toISOString() }))
    if (dryRun) {
      report.warned.push(...toReport)
      continue
    }
    const [user] = await deps.db
      .select({ name: users.name, email: users.email, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
    if (!user) continue
    // A closed account (task #202) gets no mail, but the warning is still recorded so the purge is not held forever.
    // Otherwise not recorded when the mail fails: the next run tries again, and the purge keeps waiting.
    if (!user.deletedAt && !(await sendRetentionWarning(deps, { to: { userId, name: user.name, email: user.email }, items }))) continue
    const warnedAt = deps.clock()
    for (const it of items) {
      await deps.db
        .insert(retentionWarnings)
        .values({ envelopeId: it.envelopeId, warnedAt, purgeAfter: it.purgeAfter })
        .onConflictDoUpdate({ target: retentionWarnings.envelopeId, set: { warnedAt, purgeAfter: it.purgeAfter } })
    }
    report.warned.push(...toReport)
  }
}

/** Files that belong to this envelope only (storage keys carry the envelope id). */
function ownedBy(envelopeId: string, storageKey: string): boolean {
  return storageKey.split('/').some((part) => part === envelopeId || part === `${envelopeId}.pdf`)
}

/**
 * Purge one envelope's stored files. Re-checks everything inside the transaction (still finished, not purged,
 * not on hold), so concurrent runs and holds placed meanwhile are safe. Returns false when nothing was done.
 */
export async function purgeEnvelope(deps: Deps, envelopeId: string, rule: RetentionRuleResult): Promise<boolean> {
  const now = deps.clock()
  const done = await runInTx(deps.db, async (tx) => {
    const [env] = await tx.select().from(envelopes).where(eq(envelopes.id, envelopeId)).limit(1)
    if (!env || !finishedAt(env)) return null
    const [already] = await tx.select({ id: retentionPurges.envelopeId }).from(retentionPurges).where(eq(retentionPurges.envelopeId, envelopeId)).limit(1)
    if (already) return null
    if ((await legalHoldsFor(deps, tx, [envelopeId])).size > 0) return null

    const docs = await tx
      .select({ id: documents.id, filename: documents.filename, fileId: documents.fileId })
      .from(documents)
      .where(eq(documents.envelopeId, envelopeId))
    const sigs = await tx.select({ fileId: signatures.fileId }).from(signatures).where(eq(signatures.envelopeId, envelopeId))
    const wanted = new Map<string, { kind: PurgedFile['kind']; documentId: string | null; filename: string | null }>()
    for (const d of docs) wanted.set(d.fileId, { kind: 'original', documentId: d.id, filename: d.filename })
    if (env.completedFileId) wanted.set(env.completedFileId, { kind: 'completed', documentId: null, filename: null })
    if (env.certificateFileId) wanted.set(env.certificateFileId, { kind: 'certificate', documentId: null, filename: null })
    for (const s of sigs) wanted.set(s.fileId, { kind: 'signature', documentId: null, filename: null })

    const rows = wanted.size ? await tx.select().from(files).where(inArray(files.id, [...wanted.keys()])) : []
    const mine = rows.filter((f) => ownedBy(envelopeId, f.storageKey))
    const manifest: PurgedFile[] = mine.map((f) => ({ ...wanted.get(f.id)!, sha256: f.sha256, sizeBytes: f.sizeBytes }))
    const kindOrder = { original: 0, completed: 1, certificate: 2, signature: 3 } as const
    manifest.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind])

    if (mine.length) {
      await tx
        .update(files)
        .set({ purgedAt: now })
        .where(and(inArray(files.id, mine.map((f) => f.id)), isNull(files.purgedAt)))
    }
    await tx.update(fields).set({ value: null }).where(eq(fields.envelopeId, envelopeId))
    await tx.insert(retentionPurges).values({
      envelopeId,
      workspaceId: env.workspaceId,
      purgedAt: now,
      source: rule.source,
      retentionDays: rule.days ?? 0,
      files: manifest,
      pendingKeys: mine.filter((f) => !f.purgedAt).map((f) => f.storageKey),
      blobsDeletedAt: null,
    })
    const auditFiles: JsonValue[] = manifest.map((f) => ({ kind: f.kind, sha256: f.sha256, sizeBytes: f.sizeBytes, documentId: f.documentId, filename: f.filename }))
    await recordEvent(deps, tx, {
      envelopeId,
      type: 'envelope.files_purged',
      actor: SYSTEM_ACTOR,
      meta: NO_REQUEST,
      data: { source: rule.source, retentionDays: rule.days, files: auditFiles },
    })
    return { workspaceId: env.workspaceId, title: env.title, fileCount: manifest.length }
  })
  if (!done) return false

  await deleteBlobsOf(deps, envelopeId)
  await recordOrgEvent(deps, {
    workspaceId: done.workspaceId,
    type: 'retention.envelope_purged',
    actor: { type: 'system', userId: null, apiKeyId: null, label: 'Quillsign' },
    target: { type: 'envelope', id: envelopeId, label: done.title },
    data: { source: rule.source, retentionDays: rule.days, files: done.fileCount },
  })
  return true
}

/** Delete the tombstone's pending blobs; keeps the ones that failed for the next run. */
async function deleteBlobsOf(deps: Deps, envelopeId: string): Promise<boolean> {
  const [row] = await deps.db.select().from(retentionPurges).where(eq(retentionPurges.envelopeId, envelopeId)).limit(1)
  if (!row || row.blobsDeletedAt) return false
  const failed: string[] = []
  for (const key of row.pendingKeys) {
    try {
      await deps.storage.delete(key)
    } catch (err) {
      deps.log.warn('retention blob delete failed', { envelopeId, err })
      failed.push(key)
    }
  }
  await deps.db
    .update(retentionPurges)
    .set(failed.length ? { pendingKeys: failed } : { pendingKeys: [], blobsDeletedAt: deps.clock() })
    .where(eq(retentionPurges.envelopeId, envelopeId))
  return failed.length === 0
}

async function retryPendingBlobDeletes(deps: Deps): Promise<number> {
  const pending = await deps.db
    .select({ envelopeId: retentionPurges.envelopeId })
    .from(retentionPurges)
    .where(isNull(retentionPurges.blobsDeletedAt))
    .limit(100)
  let fixed = 0
  for (const p of pending) if (await deleteBlobsOf(deps, p.envelopeId)) fixed++
  return fixed
}

/** Hourly retention job. Registered in main.ts. */
export const retentionJob: Job = {
  name: 'retention',
  everyMs: 60 * 60 * 1000,
  run: async (deps) => void (await runRetention(deps)),
}
