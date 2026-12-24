import { workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// ee billing state (security tasks #88/#89). Passed to ensureSchema via plugin.schema.
// The community `subscriptions` row stays the source of the plan; these tables make webhook processing
// idempotent and ordered, and hold the renewal grace window.

/** Every provider event we have processed (or deliberately ignored), keyed by the provider's event id. */
export const billingEvents = sqliteTable(
  'billing_events',
  {
    id: text('id').primaryKey(), // Stripe evt_…
    provider: text('provider').$type<'stripe'>().notNull(),
    type: text('type').notNull(),
    workspaceId: text('workspace_id'), // from event metadata; not a foreign key (may name an unknown workspace)
    subscriptionRef: text('subscription_ref').notNull(),
    providerStatus: text('provider_status').notNull(),
    /** The subscription reached a status it can never leave (canceled, incomplete_expired). */
    terminal: integer('terminal', { mode: 'boolean' }).notNull(),
    eventCreatedAt: integer('event_created_at', { mode: 'timestamp_ms' }).notNull(),
    outcome: text('outcome').$type<'applied' | 'stale' | 'ignored' | 'unknown_workspace'>().notNull(),
    processedAt: integer('processed_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('billing_events_subscription_ref_idx').on(t.provider, t.subscriptionRef)],
)

/** Billing state behind a workspace's provider-managed subscription row. */
export const billingSubscriptions = sqliteTable('billing_subscriptions', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  provider: text('provider').$type<'stripe'>().notNull(),
  providerRef: text('provider_ref').notNull(), // Stripe sub_…
  providerStatus: text('provider_status').notNull(), // raw Stripe status of the last applied event
  /** `created` of the last applied event; older events for this workspace are ignored. */
  lastEventAt: integer('last_event_at', { mode: 'timestamp_ms' }).notNull(),
  lastEventId: text('last_event_id').notNull(),
  /** While past_due: paid features stay on until this instant. Null = no grace (never granted while past_due). */
  graceEndsAt: integer('grace_ends_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})
