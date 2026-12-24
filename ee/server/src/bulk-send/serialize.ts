import type { BulkSend, BulkSendEvent, BulkSendProgress, BulkSendRow, BulkSendSummary } from '@quillsign/core'
import { users, type Deps } from '@quillsign/server/plugin-api'
import { asc, count, eq, inArray } from 'drizzle-orm'
import { bulkSendEvents, bulkSendRows, type BulkSendRecord, type BulkSendRowRecord } from './schema'

const iso = (d: Date | null) => (d ? d.toISOString() : null)

async function progressFor(deps: Deps, ids: string[]): Promise<Map<string, BulkSendProgress>> {
  const out = new Map<string, BulkSendProgress>()
  if (ids.length === 0) return out
  const rows = await deps.db
    .select({ id: bulkSendRows.bulkSendId, status: bulkSendRows.status, n: count() })
    .from(bulkSendRows)
    .where(inArray(bulkSendRows.bulkSendId, ids))
    .groupBy(bulkSendRows.bulkSendId, bulkSendRows.status)
  for (const id of ids) out.set(id, { total: 0, pending: 0, sent: 0, failed: 0, cancelled: 0 })
  for (const r of rows) {
    const p = out.get(r.id)!
    p.total += r.n
    if (r.status === 'pending' || r.status === 'processing') p.pending += r.n
    else p[r.status] += r.n
  }
  return out
}

async function creatorNames(deps: Deps, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await deps.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...new Set(ids)]))
  return new Map(rows.map((r) => [r.id, r.name]))
}

export async function toSummaries(deps: Deps, batches: BulkSendRecord[]): Promise<BulkSendSummary[]> {
  const [progress, names] = await Promise.all([
    progressFor(
      deps,
      batches.map((b) => b.id),
    ),
    creatorNames(
      deps,
      batches.map((b) => b.createdBy),
    ),
  ])
  return batches.map((b) => ({
    id: b.id,
    title: b.title,
    templateId: b.templateId,
    templateTitle: b.templateTitle,
    status: b.status,
    pausedReason: b.pausedReason,
    failureReason: b.failureReason,
    progress: progress.get(b.id)!,
    createdBy: { id: b.createdBy, name: names.get(b.createdBy) ?? '' },
    createdAt: b.createdAt.toISOString(),
    startedAt: iso(b.startedAt),
    finishedAt: iso(b.finishedAt),
  }))
}

export async function toBulkSend(deps: Deps, b: BulkSendRecord): Promise<BulkSend> {
  const [summary] = await toSummaries(deps, [b])
  const events = await deps.db.select().from(bulkSendEvents).where(eq(bulkSendEvents.bulkSendId, b.id)).orderBy(asc(bulkSendEvents.seq))
  return {
    ...summary!,
    subject: b.subject,
    message: b.message,
    csv: { filename: b.csvFilename, sha256: b.csvSha256, rows: b.total },
    events: events.map(
      (e): BulkSendEvent => ({
        id: e.id,
        type: e.type,
        actor: { type: e.actorType, id: e.actorId, label: e.actorLabel },
        ip: e.ip,
        userAgent: e.userAgent,
        data: e.data,
        createdAt: e.createdAt.toISOString(),
      }),
    ),
  }
}

export function toRow(r: BulkSendRowRecord): BulkSendRow {
  return {
    id: r.id,
    row: r.rowNumber,
    status: r.status,
    title: r.data.title,
    recipients: r.data.recipients.map((x) => ({ roleName: x.roleName, name: x.name, email: x.email })),
    envelopeId: r.envelopeId,
    error: r.errorCode ? { code: r.errorCode, message: r.errorMessage ?? '' } : null,
    processedAt: iso(r.processedAt),
  }
}
