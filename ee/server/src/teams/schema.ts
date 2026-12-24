import type { InviteRole, MemberEnvelopeAccess, TeamAuditType } from '@quillsign/core'
import { users, workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// ee teams tables (task #59, decision commercial:teams-api). Passed to ensureSchema via plugin.schema.
// Memberships themselves stay in the community `memberships` table (written through plugin-api helpers).

const ts = (name: string) => integer(name, { mode: 'timestamp_ms' })

/** Per-workspace team settings. No row = defaults (memberEnvelopeAccess 'view_all'). */
export const teamSettings = sqliteTable('team_settings', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  memberEnvelopeAccess: text('member_envelope_access').$type<MemberEnvelopeAccess>().notNull(),
  updatedAt: ts('updated_at').notNull(),
})

/**
 * Email invitations. The link token (32 random bytes, base64url) is stored only as sha256 hex.
 * pending = accepted_at, revoked_at null and expires_at in the future.
 */
export const teamInvitations = sqliteTable(
  'team_invitations',
  {
    id: text('id').primaryKey(), // inv_…
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text('email').notNull(), // lowercased
    role: text('role').$type<InviteRole>().notNull(),
    tokenHash: text('token_hash').notNull(),
    invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    acceptedBy: text('accepted_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: ts('revoked_at'),
  },
  (t) => [uniqueIndex('team_invitations_token_uq').on(t.tokenHash), index('team_invitations_ws_email_idx').on(t.workspaceId, t.email)],
)

/**
 * Append-only membership audit trail, hash-chained per workspace like envelope audit events:
 * hash = sha256Hex(prevHash + "\n" + canonicalJson(payload)). unique(workspace_id, seq) prevents forks.
 */
export const teamAuditEvents = sqliteTable(
  'team_audit_events',
  {
    id: text('id').primaryKey(), // tae_…
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').$type<TeamAuditType>().notNull(),
    actorUserId: text('actor_user_id'),
    actorLabel: text('actor_label').notNull(),
    targetUserId: text('target_user_id'),
    targetEmail: text('target_email'),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [uniqueIndex('team_audit_events_ws_seq_uq').on(t.workspaceId, t.seq)],
)

/**
 * Members an admin explicitly removed (task #209). SSO just-in-time provisioning consults it and refuses to
 * re-admit them; the row is cleared only when they accept a new invitation (authorized re-admission).
 * Leaving voluntarily does not create a row.
 */
export const teamMemberRemovals = sqliteTable(
  'team_member_removals',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    removedBy: text('removed_by').references(() => users.id, { onDelete: 'set null' }),
    removedAt: ts('removed_at').notNull(),
  },
  (t) => [uniqueIndex('team_member_removals_ws_user_uq').on(t.workspaceId, t.userId)],
)
