import type { OrgAuditList } from '@quillsign/core'
import { validationFailed, type Deps } from '@quillsign/server/plugin-api'
import { and, asc, desc, eq, gt, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { orgAuditEvents } from './schema'
import { toOrgAuditEvent, type OrgAuditRow } from './service'

// Query + export of a workspace's org audit log (task #101). Newest first for the list, oldest first for exports.

const TYPE_FILTER_RE = /^[a-z][a-z0-9_]*\.([a-z][a-z0-9_]*|\*)$/
const csv = (max: number) =>
  z
    .string()
    .trim()
    .max(2000)
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.string().max(128)).max(max))

const isoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s))

export const filterSchema = z
  .object({
    type: csv(30)
      .refine((xs) => xs.every((x) => TYPE_FILTER_RE.test(x)), 'Event types look like auth.login or auth.*.')
      .optional(),
    actor: csv(30).optional(),
    target: csv(30).optional(),
    outcome: z.enum(['success', 'failure']).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    q: z.string().trim().max(200).optional(),
  })
  .strip()

export const listSchema = filterSchema.extend({
  cursor: z.string().regex(/^\d{1,15}$/, 'Invalid cursor.').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

export type OrgAuditFilter = z.output<typeof filterSchema>

/** Parse query-string params; empty values count as absent. */
export function parseQuery<T extends z.ZodType>(schema: T, query: Record<string, string | undefined>): z.output<T> {
  const cleaned = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== ''))
  const parsed = schema.safeParse(cleaned)
  if (!parsed.success) {
    throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })))
  }
  return parsed.data
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`)

function conditions(workspaceId: string, f: OrgAuditFilter): SQL[] {
  const t = orgAuditEvents
  const out: SQL[] = [eq(t.workspaceId, workspaceId)]
  if (f.type?.length) {
    const exact = f.type.filter((x) => !x.endsWith('.*'))
    const areas = f.type.filter((x) => x.endsWith('.*')).map((x) => x.slice(0, -1))
    const parts: SQL[] = []
    if (exact.length) parts.push(inArray(t.type, exact))
    for (const a of areas) parts.push(sql`${t.type} LIKE ${`${escapeLike(a)}%`} ESCAPE '\\'`)
    out.push(or(...parts)!)
  }
  if (f.actor?.length) out.push(or(inArray(t.actorUserId, f.actor), inArray(t.actorApiKeyId, f.actor))!)
  if (f.target?.length) out.push(inArray(t.targetId, f.target))
  if (f.outcome) out.push(eq(t.outcome, f.outcome))
  if (f.from) out.push(gte(t.occurredAt, f.from))
  if (f.to) out.push(lt(t.occurredAt, f.to))
  if (f.q) {
    const pat = `%${escapeLike(f.q.toLowerCase())}%`
    out.push(
      or(
        sql`lower(${t.actorLabel}) LIKE ${pat} ESCAPE '\\'`,
        sql`lower(coalesce(${t.targetLabel}, '')) LIKE ${pat} ESCAPE '\\'`,
        sql`lower(${t.type}) LIKE ${pat} ESCAPE '\\'`,
        sql`coalesce(${t.ip}, '') LIKE ${pat} ESCAPE '\\'`,
      )!,
    )
  }
  return out
}

export async function listOrgEvents(
  deps: Pick<Deps, 'db'>,
  workspaceId: string,
  q: z.output<typeof listSchema>,
): Promise<OrgAuditList> {
  const where = conditions(workspaceId, q)
  if (q.cursor) where.push(lt(orgAuditEvents.seq, Number(q.cursor)))
  const rows = await deps.db
    .select()
    .from(orgAuditEvents)
    .where(and(...where))
    .orderBy(desc(orgAuditEvents.seq))
    .limit(q.limit + 1)
  const page = rows.slice(0, q.limit)
  return { items: page.map(toOrgAuditEvent), nextCursor: rows.length > q.limit ? String(page[page.length - 1]!.seq) : null }
}

/** Matching rows oldest first, in pages, for streaming exports. */
export async function* iterateOrgEvents(
  deps: Pick<Deps, 'db'>,
  workspaceId: string,
  f: OrgAuditFilter,
  pageSize = 500,
): AsyncGenerator<OrgAuditRow> {
  let after = 0
  for (;;) {
    const rows = await deps.db
      .select()
      .from(orgAuditEvents)
      .where(and(...conditions(workspaceId, f), gt(orgAuditEvents.seq, after)))
      .orderBy(asc(orgAuditEvents.seq))
      .limit(pageSize)
    for (const r of rows) yield r
    if (rows.length < pageSize) return
    after = rows[rows.length - 1]!.seq
  }
}

// ---------------------------------------------------------------- export formats

export const CSV_COLUMNS = [
  'seq', 'occurred_at', 'type', 'outcome', 'actor_type', 'actor_label', 'actor_user_id', 'actor_api_key_id',
  'target_type', 'target_id', 'target_label', 'ip', 'user_agent', 'data', 'prev_hash', 'hash',
] as const

/** RFC 4180 quoting plus spreadsheet formula neutralisation (cells starting with = + - @ tab CR). */
export function csvCell(value: string | number | null): string {
  if (value === null) return ''
  let s = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function csvRow(r: OrgAuditRow): string {
  const cells = [
    r.seq, r.occurredAt.toISOString(), r.type, r.outcome, r.actorType, r.actorLabel, r.actorUserId, r.actorApiKeyId,
    r.targetType, r.targetId, r.targetLabel, r.ip, r.userAgent, JSON.stringify(r.data), r.prevHash, r.hash,
  ]
  return cells.map(csvCell).join(',') + '\r\n'
}

export function exportStream(
  deps: Pick<Deps, 'db' | 'log'>,
  workspaceId: string,
  f: OrgAuditFilter,
  format: 'csv' | 'jsonl',
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  const rows = iterateOrgEvents(deps, workspaceId, f)
  let headerSent = format !== 'csv'
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!headerSent) {
          headerSent = true
          controller.enqueue(enc.encode(CSV_COLUMNS.join(',') + '\r\n'))
          return
        }
        // Batch up to 200 rows per chunk.
        let chunk = ''
        for (let i = 0; i < 200; i++) {
          const next = await rows.next()
          if (next.done) {
            if (chunk) controller.enqueue(enc.encode(chunk))
            controller.close()
            return
          }
          chunk += format === 'csv' ? csvRow(next.value) : JSON.stringify(toOrgAuditEvent(next.value)) + '\n'
        }
        controller.enqueue(enc.encode(chunk))
      } catch (err) {
        deps.log.error('org audit export failed', { workspaceId, err })
        controller.error(err)
      }
    },
    async cancel() {
      await rows.return(undefined)
    },
  })
}
