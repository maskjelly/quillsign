import type { PlanId } from '@quillsign/core'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createdAt, id, json, ts, updatedAt } from '../../db/columns'
import { workspaces } from '../workspaces/schema'

// Owner: entitlements module (task #9). docs/ARCHITECTURE.md §3.2, §9. Plans are code (core PLANS), not rows.

export const subscriptions = sqliteTable('subscriptions', {
  id: id(), // sub_…
  workspaceId: text('workspace_id').notNull().unique().references(() => workspaces.id, { onDelete: 'cascade' }),
  plan: text('plan').$type<PlanId>().notNull(),
  status: text('status').$type<'active' | 'trialing' | 'past_due' | 'canceled'>().notNull(),
  seats: integer('seats'),
  currentPeriodEnd: ts('current_period_end'),
  provider: text('provider').$type<'manual' | 'stripe'>().notNull(),
  providerRef: text('provider_ref'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const entitlementOverrides = sqliteTable(
  'entitlement_overrides',
  {
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    key: text('key').notNull(), // FeatureKey or LimitKey
    value: json<boolean | number | null>('value'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
)
