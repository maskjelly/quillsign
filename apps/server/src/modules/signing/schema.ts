import type { MarkMethod } from '@quillsign/core'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { createdAt, id, ts } from '../../db/columns'
import { envelopes, recipients } from '../envelopes/schema'
import { files } from '../files/schema'

// Owner: signing module (task #6). docs/ARCHITECTURE.md §3.2, §5.

/**
 * 'sign': emailed link. 'embedded': short-lived link for an ee embedded signing session (docs/EMBEDDING.md).
 * 'account': dashboard "Sign now" (POST /api/envelopes/:id/sign-link) for a signed-in, verified account (#153).
 */
export type SigningTokenPurpose = 'sign' | 'embedded' | 'account'

export const signingTokens = sqliteTable(
  'signing_tokens',
  {
    id: id(), // tok_…
    recipientId: text('recipient_id').notNull().references(() => recipients.id, { onDelete: 'cascade' }),
    envelopeId: text('envelope_id').notNull().references(() => envelopes.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(), // sha256 hex; the token itself is never stored
    purpose: text('purpose').$type<SigningTokenPurpose>().notNull(), // 'embedded' = ee embedded signing session
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [index('signing_tokens_recipient_idx').on(t.recipientId)],
)

export const signerSessions = sqliteTable('signer_sessions', {
  id: text('id').primaryKey(), // sha256 hex of the qs_signer cookie value
  recipientId: text('recipient_id').notNull().references(() => recipients.id, { onDelete: 'cascade' }),
  expiresAt: ts('expires_at').notNull(),
  createdAt: createdAt(),
})

// One consent per recipient (#71): concurrent posts insert with ON CONFLICT DO NOTHING; a correction to a new
// email deletes it so the new person consents afresh.
export const consents = sqliteTable(
  'consents',
  {
    id: id(), // cns_…
    recipientId: text('recipient_id').notNull().references(() => recipients.id, { onDelete: 'cascade' }),
    envelopeId: text('envelope_id').notNull().references(() => envelopes.id, { onDelete: 'cascade' }),
    disclosureVersion: text('disclosure_version').notNull(),
    disclosureSha256: text('disclosure_sha256').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('consents_recipient_uq').on(t.recipientId)],
)

export const signatures = sqliteTable('signatures', {
  id: id(), // sig_…
  envelopeId: text('envelope_id').notNull().references(() => envelopes.id, { onDelete: 'cascade' }),
  recipientId: text('recipient_id').notNull().references(() => recipients.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'signature' | 'initials'>().notNull(),
  method: text('method').$type<MarkMethod>().notNull(),
  fileId: text('file_id').notNull().references(() => files.id),
  sha256: text('sha256').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  createdAt: createdAt(),
})
