import type { WorkspaceRole } from '@quillsign/core'
import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { createdAt, id, updatedAt } from '../../db/columns'
import { users } from '../auth/schema'

// Owner: workspaces (built by the auth agent, task #4). docs/ARCHITECTURE.md §3.2.

export const workspaces = sqliteTable('workspaces', {
  id: id(), // ws_…
  name: text('name').notNull(),
  kind: text('kind').$type<'personal' | 'team'>().notNull(),
  createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const memberships = sqliteTable(
  'memberships',
  {
    id: id(), // mem_…
    workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<WorkspaceRole>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('memberships_workspace_user_uq').on(t.workspaceId, t.userId)],
)
