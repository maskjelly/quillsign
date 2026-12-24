import { workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// ee retention tables (task #100, decision commercial:retention). Passed to ensureSchema via plugin.schema.

/**
 * Workspace retention policy versions. Append-only: every change is a new row, the newest row applies, and the
 * rows are the change history. mode 'plan' = policy removed (the plan default applies again).
 */
export const retentionPolicies = sqliteTable(
  'retention_policies',
  {
    id: text('id').primaryKey(), // rpl_…
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<'plan' | 'days' | 'forever'>().notNull(),
    days: integer('days'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    createdById: text('created_by_id'),
    createdByLabel: text('created_by_label').notNull(),
  },
  (t) => [index('retention_policies_ws_idx').on(t.workspaceId, t.createdAt)],
)

/**
 * Legal holds. A hold is active while released_at is null; released holds stay as history. While active, the
 * retention job never purges the envelope's files and the envelope cannot be deleted. Holds stay effective even
 * if the workspace later loses the legal_hold entitlement (only release needs an admin).
 * No FK to envelopes: ee tables must not block community deletes or schema pushes.
 */
export const legalHolds = sqliteTable(
  'legal_holds',
  {
    id: text('id').primaryKey(), // lgh_…
    workspaceId: text('workspace_id').notNull(),
    envelopeId: text('envelope_id').notNull(),
    reason: text('reason').notNull(),
    placedAt: integer('placed_at', { mode: 'timestamp_ms' }).notNull(),
    placedById: text('placed_by_id'),
    placedByLabel: text('placed_by_label').notNull(),
    releasedAt: integer('released_at', { mode: 'timestamp_ms' }),
    releasedById: text('released_by_id'),
    releasedByLabel: text('released_by_label'),
    releaseReason: text('release_reason'),
  },
  (t) => [index('legal_holds_envelope_idx').on(t.envelopeId, t.releasedAt), index('legal_holds_ws_idx').on(t.workspaceId, t.releasedAt)],
)
