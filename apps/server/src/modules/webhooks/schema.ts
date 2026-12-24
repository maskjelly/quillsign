import type { WebhookDeliveryStatus, WebhookEventType, WebhookPayloadType } from '@quillsign/core'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { bool, createdAt, id, json, ts, updatedAt } from '../../db/columns'
import { users } from '../auth/schema'
import { workspaces } from '../workspaces/schema'

// Owner: webhooks module (task #105, decision backend:webhooks). Community code; cloud gates it with `webhooks`.

export const webhookEndpoints = sqliteTable(
  'webhook_endpoints',
  {
    id: id(), // whk_…
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    url: text('url').notNull(),
    description: text('description'),
    events: json<WebhookEventType[]>('events').notNull(),
    enabled: bool('enabled').notNull(),
    // The HMAC key has to be usable for signing, so it cannot be hashed. It is returned to the client
    // only on create/rotate and never by any read endpoint.
    secret: text('secret').notNull(),
    secretPrefix: text('secret_prefix').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('webhook_endpoints_workspace_idx').on(t.workspaceId)],
)

/**
 * One row per lifecycle event fanned out to webhooks. audit_event_id is unique so concurrent dispatchers
 * (several processes) never create the same event twice; null for test sends.
 */
export const webhookEvents = sqliteTable(
  'webhook_events',
  {
    id: id(), // whev_…
    auditEventId: text('audit_event_id'),
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    envelopeId: text('envelope_id'),
    type: text('type').$type<WebhookPayloadType>().notNull(),
    /** The exact JSON body that is signed and sent (stable across retries). */
    body: text('body').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    /** Audit seq within the envelope: orders events that share a millisecond. */
    auditSeq: integer('audit_seq'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('webhook_events_audit_uq').on(t.auditEventId), index('webhook_events_created_idx').on(t.createdAt)],
)

export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: id(), // whd_…
    endpointId: text('endpoint_id').notNull().references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull().references(() => webhookEvents.id, { onDelete: 'cascade' }),
    eventType: text('event_type').$type<WebhookPayloadType>().notNull(),
    status: text('status').$type<WebhookDeliveryStatus>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at'),
    /** Lease so two workers (or processes) never send the same attempt twice. */
    lockedUntil: ts('locked_until'),
    lastAttemptAt: ts('last_attempt_at'),
    responseStatus: integer('response_status'),
    responseBody: text('response_body'),
    error: text('error'),
    durationMs: integer('duration_ms'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('webhook_deliveries_endpoint_event_uq').on(t.endpointId, t.eventId),
    index('webhook_deliveries_due_idx').on(t.status, t.nextAttemptAt),
    index('webhook_deliveries_endpoint_created_idx').on(t.endpointId, t.createdAt),
  ],
)

/** Dispatcher position in audit_events (single row, name 'audit'). */
export const webhookCursors = sqliteTable('webhook_cursors', {
  name: text('name').primaryKey(),
  position: ts('position').notNull(),
})
