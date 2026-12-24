import { envelopes, recipients, signingTokens, workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// ee embedded signing tables (task #110, docs/EMBEDDING.md). Passed to ensureSchema via plugin.schema.

/** Per-workspace embedding settings: the origins that may frame embedded signer pages. */
export const embeddedSettings = sqliteTable('embedded_settings', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  /** Normalized origins (origins.ts), e.g. ["https://app.example.com", "https://*.example.com"]. */
  allowedOrigins: text('allowed_origins', { mode: 'json' }).$type<string[]>().notNull(),
  updatedBy: text('updated_by'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

/** One row per embedded signing session; the secret lives only in the URL (signing_tokens stores its hash). */
export const embeddedSessions = sqliteTable(
  'embedded_sessions',
  {
    id: text('id').primaryKey(), // ems_…
    tokenId: text('token_id')
      .notNull()
      .unique()
      .references(() => signingTokens.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').notNull(),
    envelopeId: text('envelope_id')
      .notNull()
      .references(() => envelopes.id, { onDelete: 'cascade' }),
    recipientId: text('recipient_id')
      .notNull()
      .references(() => recipients.id, { onDelete: 'cascade' }),
    apiKeyId: text('api_key_id').notNull(),
    /** The single origin the host app said will frame this session; null = any allowed origin of the workspace. */
    frameOrigin: text('frame_origin'),
    /** Deadline to open the URL; the first use starts a session of EMBEDDED_SESSION_MS (signing/resolve.ts). */
    openBy: integer('open_by', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('embedded_sessions_envelope_idx').on(t.envelopeId, t.recipientId)],
)
