import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createdAt, id, ts } from '../../db/columns'
import { workspaces } from '../workspaces/schema'

// Owner: files (internal FileService; docs/ARCHITECTURE.md §3.2). Metadata for every stored blob.

export const files = sqliteTable('files', {
  id: id(), // fil_…
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id),
  storageKey: text('storage_key').notNull().unique(),
  contentType: text('content_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  createdAt: createdAt(),
  /** Set when retention purged the blob (modules/retention); the row and its sha256 stay as evidence. */
  purgedAt: ts('purged_at'),
})
