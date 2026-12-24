import { envelopes, recipients, workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// ee SMS verification tables (task #109). Passed to ensureSchema via plugin.schema.
// Phone numbers are stored in E.164 because the provider needs them; API responses only ever carry the
// masked form. Codes are stored salted + hashed; the plain code exists only in the text message.

const ts = (name: string) => integer(name, { mode: 'timestamp_ms' })

/** One row per recipient that must pass an SMS code. Deleted with the recipient (draft full-replace PUT). */
export const smsRecipients = sqliteTable(
  'sms_recipients',
  {
    recipientId: text('recipient_id')
      .primaryKey()
      .references(() => recipients.id, { onDelete: 'cascade' }),
    envelopeId: text('envelope_id')
      .notNull()
      .references(() => envelopes.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').notNull(),
    phoneE164: text('phone_e164').notNull(),
    /** Bumped on every save by the sender: older codes and signer sessions stop counting. */
    revision: integer('revision').notNull().default(1),
    /** Wrong codes since the last save or successful verification; lockout at MAX_FAILED_TOTAL. */
    failedAttempts: integer('failed_attempts').notNull().default(0),
    lockedAt: ts('locked_at'),
    /** Compare-and-set target for the resend cooldown (atomic under concurrent sends). */
    lastSentAt: ts('last_sent_at'),
    verifiedAt: ts('verified_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [index('sms_recipients_envelope_idx').on(t.envelopeId)],
)

/** Every code sent (also the history behind the per-recipient send limits). */
export const smsCodes = sqliteTable(
  'sms_codes',
  {
    id: text('id').primaryKey(), // smc_…
    recipientId: text('recipient_id')
      .notNull()
      .references(() => recipients.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    codeHash: text('code_hash').notNull(), // `${saltHex}$${sha256Hex(salt:recipientId:code)}`
    attempts: integer('attempts').notNull().default(0),
    delivery: text('delivery').$type<'pending' | 'sent' | 'failed'>().notNull(),
    provider: text('provider'),
    providerMessageId: text('provider_message_id'),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    /** Used, superseded by a newer code, burned after too many attempts, or failed delivery. */
    consumedAt: ts('consumed_at'),
  },
  (t) => [index('sms_codes_recipient_created_idx').on(t.recipientId, t.createdAt)],
)

/** Browser sessions that passed the SMS check: cookie qs_signer_sms (sha256 stored), 12 h. */
export const smsSessions = sqliteTable('sms_sessions', {
  id: text('id').primaryKey(), // sha256 hex of the cookie value
  recipientId: text('recipient_id')
    .notNull()
    .references(() => recipients.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  createdAt: ts('created_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
})

/**
 * Metering: one row per delivered message, kept when the envelope is deleted (billing evidence).
 * `period` is the UTC month 'YYYY-MM'; `overage` marks messages beyond the plan's included credits.
 */
export const smsUsage = sqliteTable(
  'sms_usage',
  {
    id: text('id').primaryKey(), // smu_…
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    envelopeId: text('envelope_id').notNull(),
    recipientId: text('recipient_id').notNull(),
    period: text('period').notNull(),
    segments: integer('segments').notNull().default(1),
    overage: integer('overage', { mode: 'boolean' }).notNull().default(false),
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('sms_usage_workspace_period_idx').on(t.workspaceId, t.period)],
)
