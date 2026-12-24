import { users, workspaces } from '@quillsign/server/plugin-api'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { SsoDefaultRole, SsoProtocol, SsoProtocolConfig } from './provider'

// ee SSO tables (task #99). Passed to ensureSchema via plugin.schema. Postgres-portable: text ids,
// integer timestamp_ms, integer booleans, text JSON.

const ts = (name: string) => integer(name, { mode: 'timestamp_ms' })
const bool = (name: string) => integer(name, { mode: 'boolean' })

/** One SSO connection per workspace. `config` is protocol specific (OIDC today, SAML later); secrets are sealed. */
export const ssoConnections = sqliteTable('sso_connections', {
  id: text('id').primaryKey(), // ssc_…
  workspaceId: text('workspace_id')
    .notNull()
    .unique()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  protocol: text('protocol').$type<SsoProtocol>().notNull(),
  displayName: text('display_name').notNull(),
  enabled: bool('enabled').notNull(),
  /** Refuse password sign-in for accounts on this connection's verified domains (owners keep it as break-glass). */
  enforce: bool('enforce').notNull(),
  /** Create accounts and memberships on first sign-in; when off only existing members may sign in. */
  jitProvisioning: bool('jit_provisioning').notNull(),
  defaultRole: text('default_role').$type<SsoDefaultRole>().notNull(),
  config: text('config', { mode: 'json' }).$type<SsoProtocolConfig>().notNull(),
  /** Protocol secret (OIDC client secret) sealed with the instance SSO key (secrets.ts); never returned by the API. */
  secretSealed: text('secret_sealed'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
})

/**
 * Email domains a connection accepts. A domain only takes effect once verified (DNS TXT, or by the instance admin
 * on self-host). `verifiedDomain` is set to `domain` on verification; its unique index means one verified owner per
 * domain across the instance, while unverified claims never block the real owner.
 */
export const ssoDomains = sqliteTable(
  'sso_domains',
  {
    id: text('id').primaryKey(), // ssd_…
    connectionId: text('connection_id')
      .notNull()
      .references(() => ssoConnections.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').notNull(),
    domain: text('domain').notNull(), // lowercase ASCII (punycode)
    verificationToken: text('verification_token').notNull(),
    verifiedAt: ts('verified_at'),
    verifiedDomain: text('verified_domain').unique(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [uniqueIndex('sso_domains_connection_domain_uq').on(t.connectionId, t.domain)],
)

/**
 * Link between an IdP identity and a Quillsign user, per connection. The identity is the immutable pair
 * (issuer, subject) (task #205): changing the connection's issuer starts a new trust relationship, so links made
 * under the old issuer stop matching and the person relinks through a verified email. Rows from before the column
 * existed carry issuer '' and never match.
 */
export const ssoIdentities = sqliteTable(
  'sso_identities',
  {
    id: text('id').primaryKey(), // ssi_…
    connectionId: text('connection_id')
      .notNull()
      .references(() => ssoConnections.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    issuer: text('issuer').notNull().default(''),
    subject: text('subject').notNull(),
    email: text('email').notNull(), // as last asserted
    createdAt: ts('created_at').notNull(),
    lastLoginAt: ts('last_login_at').notNull(),
  },
  (t) => [uniqueIndex('sso_identities_connection_issuer_subject_uq').on(t.connectionId, t.issuer, t.subject), index('sso_identities_user_idx').on(t.userId)],
)

/**
 * A login in flight (10 minutes, single use). id = sha256(state); browserHash = sha256 of the qs_sso cookie that
 * binds the attempt to the browser that started it. `attempt` holds protocol secrets (OIDC nonce + PKCE verifier).
 */
export const ssoLoginAttempts = sqliteTable(
  'sso_login_attempts',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => ssoConnections.id, { onDelete: 'cascade' }),
    browserHash: text('browser_hash').notNull(),
    attempt: text('attempt', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    returnTo: text('return_to').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [index('sso_login_attempts_expires_idx').on(t.expiresAt)],
)

export const ssoSchema = { ssoConnections, ssoDomains, ssoIdentities, ssoLoginAttempts }
