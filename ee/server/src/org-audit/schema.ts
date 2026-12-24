import { workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// Organization audit log tables (decision commercial:org-audit, task #101). Passed to ensureSchema via
// plugin.schema. Append-only: no API updates or deletes events. Hash-chained per workspace like the
// envelope trail (modules/audit), with an independently kept head row so lost trailing rows are detected.

export const orgAuditEvents = sqliteTable(
  'org_audit_events',
  {
    id: text('id').primaryKey(), // oae_…
    workspaceId: text('workspace_id').notNull(), // no FK cascade: the log outlives what it describes
    seq: integer('seq').notNull(), // 1,2,3… per workspace
    type: text('type').notNull(),
    outcome: text('outcome').$type<'success' | 'failure'>().notNull(),
    actorType: text('actor_type').$type<'user' | 'api_key' | 'system' | 'anonymous'>().notNull(),
    actorUserId: text('actor_user_id'),
    actorApiKeyId: text('actor_api_key_id'),
    actorLabel: text('actor_label').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    targetLabel: text('target_label'),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    occurredAt: integer('occurred_at', { mode: 'timestamp_ms' }).notNull(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    uniqueIndex('org_audit_events_ws_seq_uq').on(t.workspaceId, t.seq),
    index('org_audit_events_ws_time_idx').on(t.workspaceId, t.occurredAt),
    index('org_audit_events_ws_type_idx').on(t.workspaceId, t.type),
    index('org_audit_events_ws_actor_idx').on(t.workspaceId, t.actorUserId),
  ],
)

/** Chain head per workspace (seq = event count, hash = last hash), written with every insert. */
export const orgAuditHeads = sqliteTable('org_audit_heads', {
  workspaceId: text('workspace_id').primaryKey(),
  seq: integer('seq').notNull(),
  hash: text('hash').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/** SIEM destinations. Delivery is cursor based (cursor_seq = last delivered event seq): at-least-once, in order. */
export const orgAuditSinks = sqliteTable(
  'org_audit_sinks',
  {
    id: text('id').primaryKey(), // oas_…
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').$type<'https' | 'syslog'>().notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    // https
    url: text('url'),
    format: text('format').$type<'json' | 'ndjson'>(),
    /** HMAC-SHA256 signing secret (needed in clear to sign; shown to the admin once). */
    secret: text('secret'),
    authHeaderName: text('auth_header_name'),
    authHeaderValue: text('auth_header_value'),
    // syslog over TLS
    host: text('host'),
    port: integer('port'),
    caCert: text('ca_cert'),
    // delivery state
    cursorSeq: integer('cursor_seq').notNull(),
    consecutiveFailures: integer('consecutive_failures').notNull(),
    nextAttemptAt: integer('next_attempt_at', { mode: 'timestamp_ms' }),
    leaseUntil: integer('lease_until', { mode: 'timestamp_ms' }),
    lastDeliveredAt: integer('last_delivered_at', { mode: 'timestamp_ms' }),
    lastError: text('last_error'),
    lastErrorAt: integer('last_error_at', { mode: 'timestamp_ms' }),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('org_audit_sinks_ws_idx').on(t.workspaceId)],
)

/**
 * Audit log retention setting per workspace (task #189). No row = the deployment default. Changes are recorded
 * in the log itself (audit_log.retention_updated), so this row keeps only the latest value.
 */
export const orgAuditRetention = sqliteTable('org_audit_retention', {
  workspaceId: text('workspace_id').primaryKey(),
  mode: text('mode').$type<'default' | 'days' | 'forever'>().notNull(),
  days: integer('days'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  updatedById: text('updated_by_id'),
  updatedByLabel: text('updated_by_label').notNull(),
})

/**
 * Retention anchor per workspace: the last event a purge removed. Verification starts from `hash` at seq
 * `throughSeq + 1` instead of the genesis hash. Written in the same transaction as the delete and the
 * audit_log.purged event, whose data repeats throughSeq/throughHash so the anchor itself is covered by the chain.
 */
export const orgAuditAnchors = sqliteTable('org_audit_anchors', {
  workspaceId: text('workspace_id').primaryKey(),
  throughSeq: integer('through_seq').notNull(),
  hash: text('hash').notNull(),
  /** Retention cutoff of the latest purge: events that occurred before it are gone. */
  trimmedBefore: integer('trimmed_before', { mode: 'timestamp_ms' }).notNull(),
  purgedTotal: integer('purged_total').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const orgAuditSchema = { orgAuditEvents, orgAuditHeads, orgAuditSinks, orgAuditRetention, orgAuditAnchors }
