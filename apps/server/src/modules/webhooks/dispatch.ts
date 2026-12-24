import { newId, type AuditEventType, type WebhookEventType, type WebhookPayload } from '@quillsign/core'
import { and, asc, eq, gt, gte, inArray, lt, lte, notExists, or, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { auditEvents } from '../audit/schema'
import { runInTx } from '../audit/service'
import { entitlementsFor } from '../entitlements/index'
import { envelopes, recipients } from '../envelopes/schema'
import { webhookCursors, webhookDeliveries, webhookEndpoints, webhookEvents } from './schema'

// Event dispatcher (decision backend:webhooks). The hash-chained audit log is the durable record of every
// envelope lifecycle change, so webhooks tail it instead of hooking into envelope code: an event exists for
// webhooks exactly when its state change committed. A cursor plus a lookback window (late commits) and the
// unique audit_event_id make the fan-out idempotent across ticks and processes.

/** Audit event -> webhook event. Only these audit types are delivered. */
export const AUDIT_TO_WEBHOOK: Partial<Record<AuditEventType, WebhookEventType>> = {
  'envelope.sent': 'envelope.sent',
  'recipient.viewed': 'recipient.viewed',
  'recipient.signed': 'recipient.signed',
  'recipient.declined': 'recipient.declined',
  'envelope.completed': 'envelope.completed',
  'envelope.voided': 'envelope.voided',
  'envelope.expired': 'envelope.expired',
}
const AUDIT_TYPES = Object.keys(AUDIT_TO_WEBHOOK) as AuditEventType[]

/** How far behind the cursor a scan starts: covers transactions that commit after their event timestamp. */
export const LOOKBACK_MS = 10 * 60_000
const BATCH = 200
const MAX_BATCHES_PER_TICK = 25
const CURSOR = 'audit'

type AuditRow = Pick<typeof auditEvents.$inferSelect, 'id' | 'seq' | 'type' | 'envelopeId' | 'actorType' | 'actorId' | 'data' | 'createdAt'>
type EnvelopeRow = typeof envelopes.$inferSelect
type EndpointRow = typeof webhookEndpoints.$inferSelect

const iso = (d: Date | null) => (d ? d.toISOString() : null)

async function buildPayload(deps: Pick<Deps, 'db'>, eventId: string, audit: AuditRow, env: EnvelopeRow, type: WebhookEventType): Promise<WebhookPayload> {
  const payload: WebhookPayload = {
    id: eventId,
    type,
    createdAt: audit.createdAt.toISOString(),
    workspaceId: env.workspaceId,
    data: {
      envelope: {
        id: env.id,
        title: env.title,
        status: env.status,
        createdAt: env.createdAt.toISOString(),
        sentAt: iso(env.sentAt),
        completedAt: iso(env.completedAt),
        declinedAt: iso(env.declinedAt),
        voidedAt: iso(env.voidedAt),
        expiredAt: iso(env.expiredAt),
        expiresAt: iso(env.expiresAt),
        completedSha256: env.completedSha256,
      },
    },
  }
  const data = audit.data as Record<string, unknown>
  const recipientId = typeof data.recipientId === 'string' ? data.recipientId : audit.actorType === 'recipient' ? audit.actorId : null
  if (type.startsWith('recipient.') && recipientId) {
    const [r] = await deps.db.select().from(recipients).where(and(eq(recipients.id, recipientId), eq(recipients.envelopeId, env.id))).limit(1)
    if (r) payload.data.recipient = { id: r.id, name: r.name, email: r.email, role: r.role, status: r.status, routingOrder: r.routingOrder }
  }
  if (type === 'recipient.declined' || type === 'envelope.voided') payload.data.reason = typeof data.reason === 'string' ? data.reason : null
  return payload
}

async function readCursor(deps: Pick<Deps, 'db' | 'clock'>): Promise<Date> {
  const [row] = await deps.db.select().from(webhookCursors).where(eq(webhookCursors.name, CURSOR)).limit(1)
  if (row) return row.position
  // First run: start now. Lifecycle history from before webhooks existed is never replayed.
  const now = deps.clock()
  await deps.db.insert(webhookCursors).values({ name: CURSOR, position: now }).onConflictDoNothing()
  return now
}

async function writeCursor(deps: Pick<Deps, 'db'>, position: Date): Promise<void> {
  await deps.db.update(webhookCursors).set({ position }).where(and(eq(webhookCursors.name, CURSOR), lt(webhookCursors.position, position)))
}

/**
 * Fan out audit events committed since the cursor to the subscribed, enabled endpoints of entitled
 * workspaces. Endpoints only get events that happened after they were created. Returns deliveries created.
 */
export async function dispatchWebhookEvents(deps: Deps): Promise<number> {
  const now = deps.clock()
  const cursor = await readCursor(deps)
  const since = new Date(cursor.getTime() - LOOKBACK_MS)
  const entitled = new Map<string, Promise<boolean>>()
  const isEntitled = (ws: string) => {
    let p = entitled.get(ws)
    if (!p) entitled.set(ws, (p = entitlementsFor(deps, ws).then((e) => e.has('webhooks'), () => false)))
    return p
  }

  let created = 0
  let after: { at: Date; id: string } | null = null
  let batches = 0
  for (; batches < MAX_BATCHES_PER_TICK; batches++) {
    const rows = await deps.db
      .select({
        audit: {
          id: auditEvents.id,
          seq: auditEvents.seq,
          type: auditEvents.type,
          envelopeId: auditEvents.envelopeId,
          actorType: auditEvents.actorType,
          actorId: auditEvents.actorId,
          data: auditEvents.data,
          createdAt: auditEvents.createdAt,
        },
        envelope: envelopes,
      })
      .from(auditEvents)
      .innerJoin(envelopes, eq(envelopes.id, auditEvents.envelopeId))
      .where(
        and(
          gte(auditEvents.createdAt, since),
          lte(auditEvents.createdAt, now),
          inArray(auditEvents.type, AUDIT_TYPES),
          after ? or(gt(auditEvents.createdAt, after.at), and(eq(auditEvents.createdAt, after.at), gt(auditEvents.id, after.id))) : undefined,
          notExists(deps.db.select({ one: sql`1` }).from(webhookEvents).where(eq(webhookEvents.auditEventId, auditEvents.id))),
        ),
      )
      .orderBy(asc(auditEvents.createdAt), asc(auditEvents.id))
      .limit(BATCH)
    if (rows.length === 0) break

    const workspaceIds = [...new Set(rows.map((r) => r.envelope.workspaceId))]
    const endpoints = await deps.db
      .select()
      .from(webhookEndpoints)
      .where(and(inArray(webhookEndpoints.workspaceId, workspaceIds), eq(webhookEndpoints.enabled, true)))
    const byWorkspace = new Map<string, EndpointRow[]>()
    for (const e of endpoints) byWorkspace.set(e.workspaceId, [...(byWorkspace.get(e.workspaceId) ?? []), e])

    for (const { audit, envelope } of rows) {
      const type = AUDIT_TO_WEBHOOK[audit.type]!
      const targets = (byWorkspace.get(envelope.workspaceId) ?? []).filter(
        (e) => e.events.includes(type) && e.createdAt.getTime() <= audit.createdAt.getTime(),
      )
      // No subscriber: nothing stored. A later tick sees the event again only inside the lookback window,
      // and endpoints created after it are filtered out by createdAt anyway.
      if (targets.length === 0 || !(await isEntitled(envelope.workspaceId))) continue
      try {
        created += await fanOut(deps, audit, envelope, type, targets)
      } catch (err) {
        deps.log.error('webhook dispatch failed', { auditEventId: audit.id, err })
      }
    }
    const last: AuditRow = rows.at(-1)!.audit
    after = { at: last.createdAt, id: last.id }
    if (rows.length < BATCH) break
  }
  // Backlog left (very long outage): resume from the last processed event next tick; else catch up to now.
  await writeCursor(deps, batches === MAX_BATCHES_PER_TICK && after ? after.at : now)
  return created
}

async function fanOut(deps: Deps, audit: AuditRow, env: EnvelopeRow, type: WebhookEventType, targets: EndpointRow[]): Promise<number> {
  const eventId = newId('whev')
  const body = JSON.stringify(await buildPayload(deps, eventId, audit, env, type))
  const now = deps.clock()
  return runInTx(deps.db, async (tx) => {
    const inserted = await tx
      .insert(webhookEvents)
      .values({ id: eventId, auditEventId: audit.id, workspaceId: env.workspaceId, envelopeId: env.id, type, body, occurredAt: audit.createdAt, auditSeq: audit.seq, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id })
    if (inserted.length === 0) return 0 // another dispatcher got there first
    await tx.insert(webhookDeliveries).values(
      targets.map((e) => ({
        id: newId('whd'),
        endpointId: e.id,
        eventId,
        eventType: type,
        status: 'pending' as const,
        attempts: 0,
        nextAttemptAt: now,
        createdAt: now,
        updatedAt: now,
      })),
    )
    return targets.length
  })
}

/** Test send: a `webhook.test` event and one delivery for this endpoint (attempted by the caller). */
export async function createTestDelivery(deps: Deps, endpoint: EndpointRow): Promise<string> {
  const now = deps.clock()
  const eventId = newId('whev')
  const payload: WebhookPayload = { id: eventId, type: 'webhook.test', createdAt: now.toISOString(), workspaceId: endpoint.workspaceId, data: {} }
  const deliveryId = newId('whd')
  await runInTx(deps.db, async (tx) => {
    await tx.insert(webhookEvents).values({
      id: eventId,
      auditEventId: null,
      workspaceId: endpoint.workspaceId,
      envelopeId: null,
      type: 'webhook.test',
      body: JSON.stringify(payload),
      occurredAt: now,
      createdAt: now,
    })
    await tx.insert(webhookDeliveries).values({
      id: deliveryId,
      endpointId: endpoint.id,
      eventId,
      eventType: 'webhook.test',
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    })
  })
  return deliveryId
}

/** Retention: the delivery log keeps 30 days. */
export async function pruneWebhookLog(deps: Pick<Deps, 'db' | 'clock'>, keepMs = 30 * 24 * 3600_000): Promise<void> {
  const before = new Date(deps.clock().getTime() - keepMs)
  const old = deps.db.select({ id: webhookEvents.id }).from(webhookEvents).where(lt(webhookEvents.createdAt, before))
  await deps.db.delete(webhookDeliveries).where(inArray(webhookDeliveries.eventId, old))
  await deps.db.delete(webhookEvents).where(lt(webhookEvents.createdAt, before))
}
