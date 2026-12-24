import type { ActorType, BulkSendEventType, BulkSendPauseReason, BulkSendRowStatus, BulkSendStatus } from '@quillsign/core'
import { users, workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// ee bulk send tables (task #60). Passed to ensureSchema via plugin.schema. Postgres-portable conventions
// (decision arch:db): text ids, integer timestamp_ms, text JSON. The template id is not a foreign key so a
// deleted template leaves its batch history intact (the batch then fails with a clear reason).

const ts = (name: string) => integer(name, { mode: 'timestamp_ms' })

export const bulkSends = sqliteTable(
  'bulk_sends',
  {
    id: text('id').primaryKey(), // bks_…
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    templateId: text('template_id').notNull(),
    templateTitle: text('template_title').notNull(), // snapshot for history
    subject: text('subject'),
    message: text('message'),
    status: text('status').$type<BulkSendStatus>().notNull(),
    pausedReason: text('paused_reason').$type<BulkSendPauseReason>(),
    failureReason: text('failure_reason'),
    csvFilename: text('csv_filename'),
    csvSha256: text('csv_sha256').notNull(),
    total: integer('total').notNull(),
    /** Worker lease: a job run owns the batch until this time (crash-safe, several processes). */
    leaseUntil: ts('lease_until'),
    leaseOwner: text('lease_owner'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
  },
  (t) => [
    index('bulk_sends_workspace_created_idx').on(t.workspaceId, t.createdAt),
    index('bulk_sends_status_idx').on(t.status, t.leaseUntil),
  ],
)

/** A CSV row as parsed: may carry plaintext access codes. Never stored (see BulkSendRowData). */
export interface ParsedRowData {
  title: string
  recipients: { roleId: string; roleName: string; name: string; email: string; accessCode: string | null }[]
  /** template field id -> initial value */
  prefill: Record<string, string>
}

/** One CSV row = one envelope, as stored in `data`. Access codes are kept only as verifiers (hashPassword format,
 * the same as recipients.access_code_hash); `accessCode` is legacy plaintext that migrateBulkSendAccessCodes removes. */
export interface BulkSendRowData {
  title: string
  recipients: { roleId: string; roleName: string; name: string; email: string; accessCodeHash?: string | null; accessCode?: string | null }[]
  /** template field id -> initial value */
  prefill: Record<string, string>
}

export const bulkSendRows = sqliteTable(
  'bulk_send_rows',
  {
    id: text('id').primaryKey(), // bkr_…
    bulkSendId: text('bulk_send_id')
      .notNull()
      .references(() => bulkSends.id, { onDelete: 'cascade' }),
    rowNumber: integer('row_number').notNull(), // 1-based data row of the CSV
    status: text('status').$type<BulkSendRowStatus>().notNull(),
    data: text('data', { mode: 'json' }).$type<BulkSendRowData>().notNull(),
    envelopeId: text('envelope_id'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    processedAt: ts('processed_at'),
  },
  (t) => [
    uniqueIndex('bulk_send_rows_batch_row_uq').on(t.bulkSendId, t.rowNumber),
    index('bulk_send_rows_batch_status_idx').on(t.bulkSendId, t.status, t.rowNumber),
  ],
)

/** Append-only batch audit log (who created, paused, resumed, cancelled; when it finished). */
export const bulkSendEvents = sqliteTable(
  'bulk_send_events',
  {
    id: text('id').primaryKey(), // bke_…
    bulkSendId: text('bulk_send_id')
      .notNull()
      .references(() => bulkSends.id, { onDelete: 'cascade' }),
    /** Order within the batch (events of one run can share a millisecond). */
    seq: integer('seq').notNull(),
    type: text('type').$type<BulkSendEventType>().notNull(),
    actorType: text('actor_type').$type<ActorType>().notNull(),
    actorId: text('actor_id'),
    actorLabel: text('actor_label').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('bulk_send_events_batch_idx').on(t.bulkSendId, t.createdAt)],
)

export type BulkSendRecord = typeof bulkSends.$inferSelect
export type BulkSendRowRecord = typeof bulkSendRows.$inferSelect
