import type { PurgedFile } from '@quillsign/core'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { json, ts } from '../../db/columns'
import { envelopes } from '../envelopes/schema'

// Owner: retention module (task #100, decision commercial:retention).

/**
 * Tombstone of a retention purge, one per envelope. The envelope row, its documents (with sha256), recipients
 * and audit trail stay; this row records when the stored files went and which hashes they had.
 * blobs_deleted_at stays null until every blob is gone from storage, so the job can retry failed deletes.
 */
export const retentionPurges = sqliteTable(
  'retention_purges',
  {
    envelopeId: text('envelope_id')
      .primaryKey()
      .references(() => envelopes.id),
    workspaceId: text('workspace_id').notNull(),
    purgedAt: ts('purged_at').notNull(),
    /** 'plan' (plan retention_days) or 'policy' (ee workspace policy). */
    source: text('source').$type<'plan' | 'policy'>().notNull(),
    retentionDays: integer('retention_days').notNull(), // as applied at purge time
    files: json<PurgedFile[]>('files').notNull(),
    /** Storage keys still to delete (cleared once the blobs are gone). */
    pendingKeys: json<string[]>('pending_keys').notNull(),
    blobsDeletedAt: ts('blobs_deleted_at'),
  },
  (t) => [index('retention_purges_workspace_idx').on(t.workspaceId, t.purgedAt), index('retention_purges_pending_idx').on(t.blobsDeletedAt)],
)

/**
 * The sender was told the envelope's files go on or after purge_after. A purge never happens before that
 * date; when the deadline moves later (longer policy), the sender is warned again with the new date.
 */
export const retentionWarnings = sqliteTable('retention_warnings', {
  envelopeId: text('envelope_id')
    .primaryKey()
    .references(() => envelopes.id, { onDelete: 'cascade' }),
  warnedAt: ts('warned_at').notNull(),
  purgeAfter: ts('purge_after').notNull(),
})
