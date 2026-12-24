import type { EnvelopeStatus, RecipientRole, RecipientStatus } from '@quillsign/core'
import { auditEvents, envelopes, recipients, users, type Deps } from '@quillsign/server/plugin-api'
import { and, asc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm'

// Read-only analytics queries. Every query is bounded by workspace_id and an indexed range or limit:
//   envelopes_workspace_sent_idx (workspace_id, sent_at)     range scans of sent envelopes
//   envelopes_workspace_status_updated_idx (workspace_id, status, …)   pending envelopes
//   audit_events_envelope_seq_uq / recipients_envelope_order_idx       per-envelope lookups
// Portable SQL only (SQLite now, Postgres later): no JSON operators, no date functions.

/**
 * How far before the range start an envelope may have been sent and still finish inside the range.
 * Envelopes expire at most 365 days after sending (PRODUCT limits), so terminal events never come later.
 */
export const TERMINAL_LOOKBACK_MS = 370 * 86_400_000

const TERMINAL: EnvelopeStatus[] = ['completed', 'declined', 'voided', 'expired']

export interface EnvelopeFact {
  id: string
  createdBy: string
  status: EnvelopeStatus
  sentAt: number
  completedAt: number | null
  declinedAt: number | null
  voidedAt: number | null
  expiredAt: number | null
  firstViewedAt: number | null
}

const ms = (d: Date | null) => (d ? d.getTime() : null)

/** Envelopes with any lifecycle event in [start, end): one indexed range scan on (workspace_id, sent_at). */
function factsWhere(workspaceId: string, start: number, end: number) {
  const finishedAt = sql`coalesce(${envelopes.completedAt}, ${envelopes.declinedAt}, ${envelopes.voidedAt}, ${envelopes.expiredAt})`
  return and(
    eq(envelopes.workspaceId, workspaceId),
    gte(envelopes.sentAt, new Date(start - TERMINAL_LOOKBACK_MS)),
    lt(envelopes.sentAt, new Date(end)),
    or(gte(envelopes.sentAt, new Date(start)), and(inArray(envelopes.status, TERMINAL), sql`${finishedAt} >= ${start}`)),
  )
}

/**
 * Envelopes sent in [start, end), plus envelopes sent up to TERMINAL_LOOKBACK_MS earlier that reached a
 * terminal state at or after `start`. One indexed range scan; first view comes from the immutable audit log.
 */
export async function loadEnvelopeFacts(deps: Deps, workspaceId: string, start: number, end: number): Promise<EnvelopeFact[]> {
  // Spelled out with qualified names: drizzle renders columns unqualified in single-table selects, which would
  // make the correlated envelope id bind to audit_events.id inside the subquery.
  const firstViewed = sql<number | null>`(select min(ae.created_at) from audit_events ae where ae.envelope_id = ${sql.raw('"envelopes"."id"')} and ae.type = 'recipient.viewed')`
  const rows = await deps.db
    .select({
      id: envelopes.id,
      createdBy: envelopes.createdBy,
      status: envelopes.status,
      sentAt: envelopes.sentAt,
      completedAt: envelopes.completedAt,
      declinedAt: envelopes.declinedAt,
      voidedAt: envelopes.voidedAt,
      expiredAt: envelopes.expiredAt,
      firstViewedAt: firstViewed,
    })
    .from(envelopes)
    .where(factsWhere(workspaceId, start, end))
  return rows.map((r) => ({
    id: r.id,
    createdBy: r.createdBy,
    status: r.status,
    sentAt: r.sentAt!.getTime(),
    completedAt: ms(r.completedAt),
    declinedAt: ms(r.declinedAt),
    voidedAt: ms(r.voidedAt),
    expiredAt: ms(r.expiredAt),
    firstViewedAt: r.firstViewedAt == null ? null : Number(r.firstViewedAt),
  }))
}

export interface TemplateLink { envelopeId: string; templateId: string; templateTitle: string | null; sentAt: number }

/** Template origin of the same envelopes as loadEnvelopeFacts, read from their envelope.created audit data (task #23). */
export async function loadTemplateLinks(deps: Deps, workspaceId: string, start: number, end: number): Promise<TemplateLink[]> {
  const rows = await deps.db
    .select({ envelopeId: auditEvents.envelopeId, data: auditEvents.data, sentAt: envelopes.sentAt })
    .from(envelopes)
    .innerJoin(auditEvents, eq(auditEvents.envelopeId, envelopes.id))
    .where(and(factsWhere(workspaceId, start, end), eq(auditEvents.type, 'envelope.created'), sql`${auditEvents.data} like '%"templateId"%'`))
  const links: TemplateLink[] = []
  for (const r of rows) {
    const templateId = r.data?.templateId
    if (typeof templateId !== 'string' || !templateId) continue
    const title = r.data?.templateTitle
    links.push({ envelopeId: r.envelopeId, templateId, templateTitle: typeof title === 'string' ? title : null, sentAt: r.sentAt!.getTime() })
  }
  return links
}

export interface UserLite { id: string; name: string; email: string }

export async function loadUsers(deps: Deps, ids: string[]): Promise<Map<string, UserLite>> {
  const out = new Map<string, UserLite>()
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    const rows = await deps.db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, chunk))
    for (const u of rows) out.set(u.id, u)
  }
  return out
}

export interface PendingRow { id: string; title: string; createdBy: string; sentAt: Date; expiresAt: Date | null }

/** The `limit` envelopes waiting longest for signatures (status sent), oldest first. */
export async function loadOldestPending(deps: Deps, workspaceId: string, limit: number): Promise<PendingRow[]> {
  const rows = await deps.db
    .select({ id: envelopes.id, title: envelopes.title, createdBy: envelopes.createdBy, sentAt: envelopes.sentAt, expiresAt: envelopes.expiresAt })
    .from(envelopes)
    .where(and(eq(envelopes.workspaceId, workspaceId), eq(envelopes.status, 'sent')))
    .orderBy(asc(envelopes.sentAt), asc(envelopes.id))
    .limit(limit)
  return rows.filter((r): r is PendingRow => r.sentAt !== null)
}

export interface RecipientLite {
  envelopeId: string
  name: string
  email: string
  role: RecipientRole
  status: RecipientStatus
  routingOrder: number
  viewedAt: Date | null
}

export async function loadRecipients(deps: Deps, envelopeIds: string[]): Promise<RecipientLite[]> {
  if (envelopeIds.length === 0) return []
  return deps.db
    .select({
      envelopeId: recipients.envelopeId,
      name: recipients.name,
      email: recipients.email,
      role: recipients.role,
      status: recipients.status,
      routingOrder: recipients.routingOrder,
      viewedAt: recipients.viewedAt,
    })
    .from(recipients)
    .where(inArray(recipients.envelopeId, envelopeIds))
    .orderBy(asc(recipients.envelopeId), asc(recipients.routingOrder), asc(recipients.position))
}
