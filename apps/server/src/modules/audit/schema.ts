import type { ActorType, AuditEventType } from '@quillsign/core'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { createdAt, id, json, updatedAt } from '../../db/columns'

// Owner: audit module (task #37). docs/ARCHITECTURE.md §3.2, §7. Append-only; never cascaded from envelopes.

export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: id(), // evt_…
    envelopeId: text('envelope_id').notNull(), // deliberately no FK cascade
    seq: integer('seq').notNull(), // 1,2,3… per envelope
    type: text('type').$type<AuditEventType>().notNull(),
    actorType: text('actor_type').$type<ActorType>().notNull(),
    actorId: text('actor_id'),
    actorLabel: text('actor_label').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    data: json<Record<string, unknown>>('data').notNull(),
    createdAt: createdAt(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    uniqueIndex('audit_events_envelope_seq_uq').on(t.envelopeId, t.seq),
    index('audit_events_hash_idx').on(t.hash),
    index('audit_events_created_idx').on(t.createdAt), // webhooks dispatcher tails by time (task #105)
  ],
)

/**
 * Independently retained chain head per envelope (task #87): seq = number of events (= last seq), hash = last
 * event hash. Written in the same transaction as every event insert, so a history that lost trailing rows (or
 * gained unrecorded ones) no longer verifies. Keyed by envelope id but kept here, not on `envelopes`, because
 * audit rows outlive deleted drafts.
 */
export const auditHeads = sqliteTable('audit_heads', {
  envelopeId: text('envelope_id').primaryKey(),
  seq: integer('seq').notNull(),
  hash: text('hash').notNull(),
  updatedAt: updatedAt(),
})
