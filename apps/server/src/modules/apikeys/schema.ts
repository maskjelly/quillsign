import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createdAt, id, ts } from '../../db/columns'
import { users } from '../auth/schema'
import { workspaces } from '../workspaces/schema'

// Owner: apikeys module (task #41, v1.x). docs/ARCHITECTURE.md §3.2, §8.

export const apiKeys = sqliteTable(
  'api_keys',
  {
    id: id(), // key_…
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull().references(() => users.id),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(), // first 8 chars after qs_, shown in UI
    keyHash: text('key_hash').notNull().unique(), // sha256 hex
    lastUsedAt: ts('last_used_at'),
    revokedAt: ts('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('api_keys_workspace_idx').on(t.workspaceId)],
)

/** Daily API request counter per workspace, for the api_requests_per_day limit. day = 'YYYY-MM-DD' (UTC). */
export const apiRequestCounts = sqliteTable(
  'api_request_counts',
  {
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.day] })],
)
