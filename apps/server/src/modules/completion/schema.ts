import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createdAt, ts, updatedAt } from '../../db/columns'
import { envelopes, recipients } from '../envelopes/schema'

// Owner: completion module (tasks #61, #66, #67, #117). docs/ARCHITECTURE.md §6.5.

export type CompletionFailure = 'integrity' | 'unrenderable'

/**
 * One row per envelope that reached "all signers signed": the completion lease. A worker renders only while it
 * holds an unexpired lease (claimed with a conditional update) and publishes only if the lease is still its own,
 * so overlapping workers can never both publish or overwrite each other's bytes.
 */
export const envelopeCompletions = sqliteTable('envelope_completions', {
  envelopeId: text('envelope_id')
    .primaryKey()
    .references(() => envelopes.id, { onDelete: 'cascade' }),
  /** Random id of the attempt holding the lease; also names that attempt's blobs. Null when free. */
  leaseId: text('lease_id'),
  leaseUntil: ts('lease_until'),
  /**
   * Set when retries stop until someone acts: 'integrity' when stored originals did not match their frozen digests;
   * 'unrenderable' when a document's form cannot be flattened (PdfFlattenError, #117: deterministic, so retrying
   * cannot help; the sender must void and resend with a flattened copy).
   */
  failure: text('failure').$type<CompletionFailure>(),
  /** The document that could not be rendered ('unrenderable' only). */
  failedDocumentId: text('failed_document_id'),
  lastError: text('last_error'),
  publishedAt: ts('published_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export type CompletionDeliveryStatus = 'pending' | 'sent' | 'failed'

/**
 * Completion mail outbox: written in the same transaction that publishes the completion, one row per party
 * ('sender' or the recipient id), then dispatched with retries. The primary key makes delivery idempotent.
 */
export const completionDeliveries = sqliteTable(
  'completion_deliveries',
  {
    envelopeId: text('envelope_id')
      .notNull()
      .references(() => envelopes.id, { onDelete: 'cascade' }),
    /** 'sender' or a recipient id: the stable identity of this delivery. */
    party: text('party').notNull(),
    recipientId: text('recipient_id').references(() => recipients.id, { onDelete: 'cascade' }),
    userId: text('user_id'),
    name: text('name').notNull(),
    email: text('email').notNull(),
    status: text('status').$type<CompletionDeliveryStatus>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at').notNull(),
    leaseId: text('lease_id'),
    leaseUntil: ts('lease_until'),
    lastError: text('last_error'),
    sentAt: ts('sent_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.envelopeId, t.party] }), index('completion_deliveries_due_idx').on(t.status, t.nextAttemptAt)],
)
