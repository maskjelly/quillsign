import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { bool, createdAt, id, ts, updatedAt } from '../../db/columns'
import { envelopes, recipients } from '../envelopes/schema'

// Owner: reminders module (task #24). Automatic reminder schedules, per envelope.

/** One row per envelope that has reminder settings; no row = DEFAULT_REMINDER_SETTINGS (off). */
export const envelopeReminderSettings = sqliteTable('envelope_reminder_settings', {
  envelopeId: text('envelope_id')
    .primaryKey()
    .references(() => envelopes.id, { onDelete: 'cascade' }),
  enabled: bool('enabled').notNull(),
  firstAfterDays: integer('first_after_days').notNull(),
  repeatEveryDays: integer('repeat_every_days'), // null = remind once
  maxReminders: integer('max_reminders').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** Every automatic reminder sent (manual ones live in recipients.last_reminded_at + the audit trail). */
export const reminderSends = sqliteTable(
  'reminder_sends',
  {
    id: id(), // rms_…
    envelopeId: text('envelope_id')
      .notNull()
      .references(() => envelopes.id, { onDelete: 'cascade' }),
    recipientId: text('recipient_id')
      .notNull()
      .references(() => recipients.id, { onDelete: 'cascade' }),
    email: text('email').notNull(), // lowercased; for the per-address daily cap
    sentAt: ts('sent_at').notNull(),
  },
  (t) => [index('reminder_sends_recipient_idx').on(t.recipientId), index('reminder_sends_email_sent_idx').on(t.email, t.sentAt)],
)
