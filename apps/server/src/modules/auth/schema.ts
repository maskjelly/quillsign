import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { bool, createdAt, id, ts, updatedAt } from '../../db/columns'
import { workspaces } from '../workspaces/schema'

// Owner: auth module (docs/ARCHITECTURE.md §3.2). Columns are binding; add freely, never rename without a decision.

export const users = sqliteTable('users', {
  id: id(), // usr_…
  email: text('email').notNull().unique(), // lowercased, trimmed
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(), // scrypt$N$r$p$salt$hash
  emailVerifiedAt: ts('email_verified_at'),
  isInstanceAdmin: bool('is_instance_admin').notNull().default(false),
  /** Set when the account was closed (task #113): the row stays, anonymized, so sent envelopes keep their sender id. */
  deletedAt: ts('deleted_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(), // sha256 hex of the qs_session cookie token
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    activeWorkspaceId: text('active_workspace_id').notNull().references(() => workspaces.id),
    csrfToken: text('csrf_token').notNull(),
    createdAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
)

const tokenColumns = () => ({
  id: text('id').primaryKey(), // sha256 hex of the emailed token
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
})

export const passwordResetTokens = sqliteTable('password_reset_tokens', tokenColumns())
export const emailVerificationTokens = sqliteTable('email_verification_tokens', tokenColumns())
