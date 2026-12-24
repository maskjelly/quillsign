import { workspaces } from '@quillsign/server/plugin-api'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// ee branding table (docs/ARCHITECTURE.md §3.2 "ee tables", task #11). Passed to ensureSchema via plugin.schema.
// The logo blob lives in storage at storageKeys.brandingLogo(workspaceId, revision, ext), a key written once per
// upload; its metadata is kept here (not in `files`) because a workspace has exactly one current logo. The row's
// logo_storage_key is the reference that is swapped atomically (service.ts setLogo / deleteLogo).

export const branding = sqliteTable('branding', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  accentColor: text('accent_color'), // '#rrggbb', contrast-checked against white
  logoStorageKey: text('logo_storage_key'),
  logoContentType: text('logo_content_type').$type<'image/png' | 'image/jpeg'>(),
  logoSha256: text('logo_sha256'),
  logoSizeBytes: integer('logo_size_bytes'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})
