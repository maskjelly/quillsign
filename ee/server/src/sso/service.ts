import { newId, randomToken } from '@quillsign/core'
import {
  addMembership,
  AppError,
  createExternalUser,
  entitlementsFor,
  getMembershipRole,
  notFound,
  recordOrgEvent,
  recoverUnverifiedAccountByProof,
  sha256HexSync,
  timingSafeEqual,
  users,
  validationFailed,
  workspaces,
  type ClientMeta,
  type Deps,
  type OrgEventActor,
  type PasswordAuthBlock,
} from '@quillsign/server/plugin-api'
import { and, eq, lt } from 'drizzle-orm'
import {
  emailDomain,
  hasVerificationRecord,
  MAX_DOMAINS_PER_CONNECTION,
  normalizeDomain,
  txtRecordName,
  txtRecordValue,
  type ResolveTxt,
} from './domains'
import { DEFAULT_OIDC_SCOPES, discoverOidc, type UrlPolicy } from './oidc-config'
import { SsoError, type SsoDefaultRole, type SsoProtocol, type SsoProtocolHandler } from './provider'
import { seatUsage } from '../teams/service'
import { isSsoJitHeld } from '../teams/backfill'
import { teamMemberRemovals } from '../teams/schema'
import { ssoConnections, ssoDomains, ssoIdentities, ssoLoginAttempts } from './schema'
import { SSO_KEY_MISSING_MESSAGE, type SecretBox } from './secrets'
import type { SsoConnectionInput, SsoConnectionResponse, SsoConnectionView, SsoDiscoverResponse } from './types'

// SSO connections, domain verification and the browser login flow (task #99). Protocol details live behind
// SsoProtocolHandler (provider.ts); everything here is protocol neutral.

export interface SsoRuntime {
  deps: Deps
  box: SecretBox
  handlers: Record<SsoProtocol, SsoProtocolHandler>
  fetch: typeof fetch
  resolveTxt: ResolveTxt
  urlPolicy: UrlPolicy
}

export type ConnectionRow = typeof ssoConnections.$inferSelect
type DomainRow = typeof ssoDomains.$inferSelect

export const LOGIN_ATTEMPT_TTL_MS = 10 * 60 * 1000
export const DEFAULT_RETURN_TO = '/dashboard'

export const redirectUriFor = (deps: Pick<Deps, 'config'>) => `${deps.config.appUrl}/api/ee/sso/callback`
export const startPathFor = (connectionId: string) => `/api/ee/sso/start?connection=${connectionId}`

/** Only same-app absolute paths; anything else (//host, /\host, URLs) falls back to the dashboard. */
export function safeReturnTo(raw: string | undefined | null): string {
  if (!raw || raw.length > 512 || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || /[\u0000-\u001f\\]/.test(raw)) {
    return DEFAULT_RETURN_TO
  }
  return raw
}

// ---------------------------------------------------------------- reads

export async function getConnection(rt: SsoRuntime, workspaceId: string): Promise<ConnectionRow | null> {
  const [row] = await rt.deps.db.select().from(ssoConnections).where(eq(ssoConnections.workspaceId, workspaceId)).limit(1)
  return row ?? null
}

async function getConnectionById(rt: SsoRuntime, id: string): Promise<ConnectionRow | null> {
  if (!/^ssc_[a-z0-9]{1,40}$/.test(id)) return null
  const [row] = await rt.deps.db.select().from(ssoConnections).where(eq(ssoConnections.id, id)).limit(1)
  return row ?? null
}

async function listDomains(rt: SsoRuntime, connectionId: string): Promise<DomainRow[]> {
  return rt.deps.db.select().from(ssoDomains).where(eq(ssoDomains.connectionId, connectionId)).orderBy(ssoDomains.domain)
}

/** The enabled connection whose VERIFIED domains include the email's domain. */
async function connectionForEmail(rt: SsoRuntime, email: string): Promise<ConnectionRow | null> {
  const domain = emailDomain(email)
  if (!domain) return null
  const [row] = await rt.deps.db
    .select({ conn: ssoConnections })
    .from(ssoDomains)
    .innerJoin(ssoConnections, eq(ssoConnections.id, ssoDomains.connectionId))
    .where(eq(ssoDomains.verifiedDomain, domain))
    .limit(1)
  return row?.conn ?? null
}

/**
 * `conn` when it is enabled and its workspace currently holds the `sso` entitlement, else null
 * (a lapsed license turns SSO off rather than locking anyone out).
 */
async function usable(rt: SsoRuntime, conn: ConnectionRow | null): Promise<ConnectionRow | null> {
  if (!conn?.enabled) return null
  return (await entitlementsFor(rt.deps, conn.workspaceId)).has('sso') ? conn : null
}

export async function connectionResponse(rt: SsoRuntime, workspaceId: string): Promise<SsoConnectionResponse> {
  const conn = await getConnection(rt, workspaceId)
  return {
    connection: conn ? toView(conn, await listDomains(rt, conn.id)) : null,
    redirectUri: redirectUriFor(rt.deps),
    secretKeyConfigured: rt.box.configured,
  }
}

function toView(row: ConnectionRow, domains: DomainRow[]): SsoConnectionView {
  return {
    id: row.id,
    protocol: row.protocol,
    displayName: row.displayName,
    enabled: row.enabled,
    enforce: row.enforce,
    jitProvisioning: row.jitProvisioning,
    defaultRole: row.defaultRole,
    issuer: row.config.issuer,
    clientId: row.config.clientId,
    scopes: row.config.scopes,
    hasClientSecret: row.secretSealed !== null,
    domains: domains.map((d) => ({
      domain: d.domain,
      verified: d.verifiedAt !== null,
      verifiedAt: d.verifiedAt?.toISOString() ?? null,
      txtRecord: { name: txtRecordName(d.domain), value: txtRecordValue(d.verificationToken) },
    })),
    startPath: startPathFor(row.id),
    discoveredAt: row.config.discoveredAt,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

// ---------------------------------------------------------------- admin writes

export interface AdminActor {
  userId: string
  workspaceId: string
  actor: OrgEventActor
  meta: ClientMeta
  isInstanceAdmin: boolean
}

async function assertTeamWorkspace(rt: SsoRuntime, workspaceId: string) {
  const [ws] = await rt.deps.db.select({ kind: workspaces.kind }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1)
  if (!ws) throw notFound('Workspace not found.')
  if (ws.kind !== 'team') {
    throw new AppError('invalid_state', 'Single sign-on is set up on a team workspace. Switch to your team workspace first.')
  }
}

function audit(rt: SsoRuntime, a: AdminActor, type: string, data: Record<string, unknown>, target?: { type: string; id: string; label?: string }) {
  return recordOrgEvent(rt.deps, { workspaceId: a.workspaceId, type, actor: a.actor, target: target ?? null, data, ip: a.meta.ip, userAgent: a.meta.userAgent })
}

export async function saveConnection(rt: SsoRuntime, a: AdminActor, input: SsoConnectionInput): Promise<SsoConnectionResponse> {
  await assertTeamWorkspace(rt, a.workspaceId)
  const existing = await getConnection(rt, a.workspaceId)
  if (!existing && !input.clientSecret) throw validationFailed([{ path: 'clientSecret', message: 'Enter the client secret from your identity provider.' }])
  if (!rt.box.configured) throw new AppError('invalid_state', SSO_KEY_MISSING_MESSAGE)

  const now = rt.deps.clock()
  let discovered
  try {
    discovered = await discoverOidc(rt.fetch, input.issuer, rt.urlPolicy, now)
  } catch (err) {
    if (err instanceof SsoError) throw validationFailed([{ path: 'issuer', message: err.message }], err.message)
    throw err
  }
  // The stored client secret is bound to where it is sent: a new issuer, client ID or token endpoint must come with
  // a fresh secret, so an admin cannot redirect the existing credential to another token service (#215).
  if (existing && !input.clientSecret) {
    const prev = existing.config
    const moved = prev.issuer !== discovered.issuer || prev.clientId !== input.clientId || prev.tokenEndpoint !== discovered.tokenEndpoint
    if (moved) {
      throw validationFailed(
        [{ path: 'clientSecret', message: 'Enter the client secret again: the issuer, client ID or token endpoint changed.' }],
        'Changing the issuer, client ID or token endpoint requires the client secret again.',
      )
    }
  }
  const scopes = [...new Set(['openid', ...(input.scopes ?? DEFAULT_OIDC_SCOPES)])]
  const id = existing?.id ?? newId('ssc')
  const values = {
    protocol: 'oidc' as const,
    displayName: input.displayName?.trim() || existing?.displayName || 'Single sign-on',
    enabled: input.enabled ?? existing?.enabled ?? true,
    enforce: input.enforce ?? existing?.enforce ?? false,
    jitProvisioning: input.jitProvisioning ?? existing?.jitProvisioning ?? true,
    defaultRole: input.defaultRole ?? existing?.defaultRole ?? ('member' as SsoDefaultRole),
    config: { ...discovered, clientId: input.clientId, scopes },
    secretSealed: input.clientSecret ? rt.box.seal(input.clientSecret, id) : (existing?.secretSealed ?? null),
    updatedAt: now,
  }
  if (existing) {
    await rt.deps.db.update(ssoConnections).set(values).where(eq(ssoConnections.id, id))
  } else {
    await rt.deps.db.insert(ssoConnections).values({ id, workspaceId: a.workspaceId, createdBy: a.userId, createdAt: now, ...values })
  }
  await audit(
    rt,
    a,
    'sso.config_updated',
    {
      action: existing ? 'updated' : 'created',
      protocol: 'oidc',
      issuer: values.config.issuer,
      clientId: input.clientId,
      enabled: values.enabled,
      enforce: values.enforce,
      jitProvisioning: values.jitProvisioning,
      defaultRole: values.defaultRole,
      clientSecretChanged: Boolean(input.clientSecret),
    },
    { type: 'sso_connection', id, label: values.displayName },
  )
  return connectionResponse(rt, a.workspaceId)
}

export async function deleteConnection(rt: SsoRuntime, a: AdminActor): Promise<void> {
  const conn = await getConnection(rt, a.workspaceId)
  if (!conn) throw notFound('No single sign-on connection is set up.')
  await rt.deps.db.delete(ssoConnections).where(eq(ssoConnections.id, conn.id))
  await audit(rt, a, 'sso.config_updated', { action: 'deleted', issuer: conn.config.issuer }, { type: 'sso_connection', id: conn.id, label: conn.displayName })
}

async function requireConnection(rt: SsoRuntime, workspaceId: string): Promise<ConnectionRow> {
  const conn = await getConnection(rt, workspaceId)
  if (!conn) throw notFound('Set up the single sign-on connection first.')
  return conn
}

function parseDomain(input: string): string {
  const domain = normalizeDomain(input)
  if (!domain) throw validationFailed([{ path: 'domain', message: 'Enter a domain like example.com.' }])
  return domain
}

export async function addDomain(rt: SsoRuntime, a: AdminActor, input: string): Promise<SsoConnectionResponse> {
  const conn = await requireConnection(rt, a.workspaceId)
  const domain = parseDomain(input)
  const existing = await listDomains(rt, conn.id)
  if (existing.some((d) => d.domain === domain)) throw new AppError('conflict', `${domain} is already on this connection.`)
  if (existing.length >= MAX_DOMAINS_PER_CONNECTION) throw new AppError('conflict', `A connection can have at most ${MAX_DOMAINS_PER_CONNECTION} domains.`)
  try {
    await rt.deps.db.insert(ssoDomains).values({
      id: newId('ssd'),
      connectionId: conn.id,
      workspaceId: a.workspaceId,
      domain,
      verificationToken: randomToken(),
      verifiedAt: null,
      verifiedDomain: null,
      createdAt: rt.deps.clock(),
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('conflict', `${domain} is already on this connection.`)
    throw err
  }
  await audit(rt, a, 'sso.config_updated', { action: 'domain_added', domain }, { type: 'sso_connection', id: conn.id, label: conn.displayName })
  return connectionResponse(rt, a.workspaceId)
}

/**
 * Verify a domain by its DNS TXT record. On self-host the instance admin may instead vouch for it
 * (method 'instance_admin'), since they operate the whole instance.
 */
export async function verifyDomain(rt: SsoRuntime, a: AdminActor, input: string, method: 'dns' | 'instance_admin'): Promise<SsoConnectionResponse> {
  const conn = await requireConnection(rt, a.workspaceId)
  const domain = parseDomain(input)
  const [row] = await rt.deps.db
    .select()
    .from(ssoDomains)
    .where(and(eq(ssoDomains.connectionId, conn.id), eq(ssoDomains.domain, domain)))
    .limit(1)
  if (!row) throw notFound(`${domain} is not on this connection.`)
  if (row.verifiedAt) return connectionResponse(rt, a.workspaceId)

  if (method === 'instance_admin') {
    if (rt.deps.config.mode !== 'selfhost' || !a.isInstanceAdmin) {
      throw new AppError('forbidden', 'Only the instance administrator of a self-hosted server can verify a domain without DNS.')
    }
  } else if (!(await hasVerificationRecord(rt.resolveTxt, domain, row.verificationToken))) {
    throw new AppError(
      'invalid_state',
      `We could not find the TXT record ${txtRecordName(domain)} with the expected value. DNS changes can take a while to appear; try again later.`,
    )
  }
  const now = rt.deps.clock()
  try {
    await rt.deps.db.update(ssoDomains).set({ verifiedAt: now, verifiedDomain: domain }).where(eq(ssoDomains.id, row.id))
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('conflict', `${domain} is already verified by another workspace.`)
    throw err
  }
  await audit(rt, a, 'sso.domain_verified', { domain, method }, { type: 'sso_connection', id: conn.id, label: conn.displayName })
  return connectionResponse(rt, a.workspaceId)
}

export async function removeDomain(rt: SsoRuntime, a: AdminActor, input: string): Promise<SsoConnectionResponse> {
  const conn = await requireConnection(rt, a.workspaceId)
  const domain = parseDomain(input)
  const res = await rt.deps.db
    .delete(ssoDomains)
    .where(and(eq(ssoDomains.connectionId, conn.id), eq(ssoDomains.domain, domain)))
    .returning({ id: ssoDomains.id })
  if (!res.length) throw notFound(`${domain} is not on this connection.`)
  await audit(rt, a, 'sso.config_updated', { action: 'domain_removed', domain }, { type: 'sso_connection', id: conn.id, label: conn.displayName })
  return connectionResponse(rt, a.workspaceId)
}

// ---------------------------------------------------------------- discovery + password policy

export async function discover(rt: SsoRuntime, email: string): Promise<SsoDiscoverResponse> {
  const conn = await usable(rt, await connectionForEmail(rt, email))
  if (!conn) return { sso: false, enforced: false, displayName: null, startPath: null }
  return { sso: true, enforced: conn.enforce, displayName: conn.displayName, startPath: startPathFor(conn.id) }
}

/**
 * hooks.passwordAuthPolicy: refuse password signup/login/reset for emails on an enforcing connection's verified
 * domain. Workspace owners keep password sign-in as break-glass (an IdP outage must not lock the org out).
 */
export function createPasswordAuthPolicy(rt: SsoRuntime) {
  return async (email: string): Promise<PasswordAuthBlock | null> => {
    const found = await connectionForEmail(rt, email)
    const conn = found?.enforce ? await usable(rt, found) : null
    if (!conn) return null
    const [user] = await rt.deps.db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)
    if (user && (await getMembershipRole(rt.deps.db, user.id, conn.workspaceId)) === 'owner') return null
    await recordOrgEvent(rt.deps, {
      workspaceId: conn.workspaceId,
      type: 'auth.password_login_blocked',
      actor: { type: 'anonymous', label: email },
      outcome: 'failure',
      data: { reason: 'sso_enforced', domain: emailDomain(email) },
      subjectEmail: email,
    })
    return {
      message: `${conn.displayName} requires single sign-on for this email address. Continue with SSO.`,
      ssoStartPath: startPathFor(conn.id),
    }
  }
}

// ---------------------------------------------------------------- browser login

/** Begin a login: persists the attempt (state, protocol secrets, browser binding) and returns the IdP URL. */
export async function startLogin(
  rt: SsoRuntime,
  input: { connectionId?: string; email?: string; returnTo?: string; browserToken: string },
): Promise<string> {
  const found = input.connectionId ? await getConnectionById(rt, input.connectionId) : input.email ? await connectionForEmail(rt, input.email) : null
  const conn = await usable(rt, found)
  if (!conn) throw new SsoError('sso_unavailable', 'No usable SSO connection for this request.')
  const now = rt.deps.clock()
  const state = randomToken()
  const { redirectUrl, attempt } = await rt.handlers[conn.protocol].begin({ config: conn.config, redirectUri: redirectUriFor(rt.deps), state })
  await rt.deps.db.delete(ssoLoginAttempts).where(lt(ssoLoginAttempts.expiresAt, now))
  await rt.deps.db.insert(ssoLoginAttempts).values({
    id: sha256HexSync(state),
    connectionId: conn.id,
    browserHash: sha256HexSync(input.browserToken),
    attempt,
    returnTo: safeReturnTo(input.returnTo),
    createdAt: now,
    expiresAt: new Date(now.getTime() + LOGIN_ATTEMPT_TTL_MS),
  })
  return redirectUrl
}

export interface CompletedLogin {
  userId: string
  workspaceId: string
  returnTo: string
}

/** Validate the IdP response, resolve/provision the user and membership. The caller issues the session. */
export async function completeLogin(
  rt: SsoRuntime,
  input: { params: Record<string, string>; browserToken: string | undefined; meta: ClientMeta },
): Promise<CompletedLogin> {
  const state = input.params.state ?? input.params.RelayState
  if (!state || state.length > 256) throw new SsoError('state_invalid', 'Missing state.')
  // Single use: the row is deleted whether or not the rest succeeds.
  const [row] = await rt.deps.db.delete(ssoLoginAttempts).where(eq(ssoLoginAttempts.id, sha256HexSync(state))).returning()
  if (!row) throw new SsoError('state_invalid', 'Unknown or already used state.')
  if (!input.browserToken || !timingSafeEqual(sha256HexSync(input.browserToken), row.browserHash)) {
    throw new SsoError('state_invalid', 'The login was started in another browser.')
  }
  const now = rt.deps.clock()
  if (row.expiresAt.getTime() <= now.getTime()) throw new SsoError('state_expired', 'The login attempt expired.')

  const conn = await usable(rt, await getConnectionById(rt, row.connectionId))
  if (!conn) throw new SsoError('sso_unavailable', 'The SSO connection is disabled or no longer entitled.')

  try {
    let secret: string | null = null
    if (conn.secretSealed) {
      const opened = rt.box.open(conn.secretSealed, conn.id)
      secret = opened.plain
      // Compare-and-set (#229): only re-seal the exact row we read, so a concurrent provider edit is never overwritten with the old secret.
      if (opened.stale) {
        await rt.deps.db
          .update(ssoConnections)
          .set({ secretSealed: rt.box.seal(secret, conn.id) })
          .where(and(eq(ssoConnections.id, conn.id), eq(ssoConnections.secretSealed, conn.secretSealed), eq(ssoConnections.updatedAt, conn.updatedAt)))
      }
    }
    const identity = await rt.handlers[conn.protocol].complete({
      config: conn.config,
      secret,
      redirectUri: redirectUriFor(rt.deps),
      params: input.params,
      attempt: row.attempt,
    })
    if (identity.emailVerified === false) throw new SsoError('email_unverified', 'The identity provider says the email address is not verified.')
    const email = identity.email.trim().toLowerCase()
    const domain = emailDomain(email)
    const domains = await listDomains(rt, conn.id)
    if (!domain || !domains.some((d) => d.verifiedDomain === domain)) {
      throw new SsoError('domain_not_allowed', `Email domain ${domain ?? '(invalid)'} is not a verified domain of this connection.`)
    }
    const name = (identity.name ?? email.slice(0, email.indexOf('@'))).slice(0, 100)
    // The identity is (issuer, full subject) (#205): never truncate, two subjects must not collapse into one link.
    if (!identity.subject || identity.subject.length > 255) throw new SsoError('token_invalid', 'The subject is empty or longer than 255 characters.')
    const resolved = await resolveUser(rt, conn, {
      issuer: conn.config.issuer,
      subject: identity.subject,
      email,
      emailVerified: identity.emailVerified === true,
      name,
      now,
    })

    await recordOrgEvent(rt.deps, {
      workspaceId: conn.workspaceId,
      type: 'auth.sso_login',
      actor: { type: 'user', userId: resolved.userId, label: `${name} <${email}>` },
      target: { type: 'sso_connection', id: conn.id, label: conn.displayName },
      data: { protocol: conn.protocol, issuer: conn.config.issuer, subject: identity.subject.slice(0, 255) },
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      subjectUserId: resolved.userId,
    })
    if (resolved.recovered) {
      await recordOrgEvent(rt.deps, {
        workspaceId: conn.workspaceId,
        type: 'auth.email_verified',
        actor: { type: 'system', label: `SSO (${conn.displayName})` },
        target: { type: 'user', id: resolved.userId, label: `${name} <${email}>` },
        data: { method: 'sso', credentialsRevoked: true },
        ip: input.meta.ip,
        userAgent: input.meta.userAgent,
        subjectUserId: resolved.userId,
      })
    }
    if (resolved.provisioned !== 'none') {
      await recordOrgEvent(rt.deps, {
        workspaceId: conn.workspaceId,
        type: 'sso.user_provisioned',
        actor: { type: 'system', label: `SSO (${conn.displayName})` },
        target: { type: 'user', id: resolved.userId, label: `${name} <${email}>` },
        data: { created: resolved.provisioned === 'account', role: conn.defaultRole },
        ip: input.meta.ip,
        userAgent: input.meta.userAgent,
      })
    }
    return { userId: resolved.userId, workspaceId: conn.workspaceId, returnTo: row.returnTo }
  } catch (err) {
    const sso = err instanceof SsoError ? err : new SsoError('internal', 'Unexpected SSO failure.', { cause: err })
    await recordOrgEvent(rt.deps, {
      workspaceId: conn.workspaceId,
      type: 'auth.sso_login_failed',
      actor: { type: 'anonymous', label: 'SSO login' },
      target: { type: 'sso_connection', id: conn.id, label: conn.displayName },
      outcome: 'failure',
      data: { reason: sso.code, message: sso.message.slice(0, 300) },
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
    })
    throw sso
  }
}

/** Fail closed (#240): no JIT provisioning while the team member removal backfill has not succeeded. */
function assertJitAvailable(rt: SsoRuntime): void {
  if (isSsoJitHeld(rt.deps)) {
    throw new SsoError('not_provisioned', 'Automatic provisioning is unavailable until a pending data migration completes. Ask a workspace admin to invite you.')
  }
}

/**
 * Find the user for an asserted identity: an existing link (connection + issuer + subject), else, only when the IdP
 * positively verified the exact email, the account with that email (linked now: the domain is verified, so the
 * organization controls that mailbox; an unverified account is taken over with its credentials revoked), else a
 * new account (JIT). Ensures membership of the connection's workspace with the default role. One retry covers two
 * concurrent first logins of the same person.
 */
async function resolveUser(
  rt: SsoRuntime,
  conn: ConnectionRow,
  id: { issuer: string; subject: string; email: string; emailVerified: boolean; name: string; now: Date },
): Promise<{ userId: string; provisioned: 'none' | 'membership' | 'account'; recovered: boolean }> {
  // Same seat rule as invitations (teams): members + pending invitations against the plan's seats, if any.
  const ent = await entitlementsFor(rt.deps, conn.workspaceId)
  for (let attempt = 0; ; attempt++) {
    try {
      return await rt.deps.db.transaction(async (tx) => {
        let provisioned: 'none' | 'membership' | 'account' = 'none'
        let recovered = false
        // Links are bound to the issuer they were made under (#205): after an issuer change nothing matches and
        // the person relinks below, which needs a verified email.
        const [link] = await tx
          .select()
          .from(ssoIdentities)
          .where(and(eq(ssoIdentities.connectionId, conn.id), eq(ssoIdentities.issuer, id.issuer), eq(ssoIdentities.subject, id.subject)))
          .limit(1)
        let userId = link?.userId
        if (!userId) {
          // Linking or provisioning by email needs the IdP's positive proof of this exact mailbox (#203): a
          // missing email_verified may mean the IdP lets users type any address.
          if (!id.emailVerified) {
            throw new SsoError('email_unverified', 'The identity provider did not assert that this email address is verified, so it cannot be linked or provisioned.')
          }
          const [user] = await tx.select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.email, id.email)).limit(1)
          if (user) {
            userId = user.id
            // Never adopt an account whose owner never proved the mailbox (#204): it may have been registered by
            // someone else before SSO. The IdP just proved it, so the mailbox owner takes the account over and
            // every credential the registrant could hold (sessions, API keys, password, links) is revoked.
            if (!user.emailVerifiedAt) {
              if (!(await recoverUnverifiedAccountByProof(tx, { userId: user.id, provenEmail: id.email, now: id.now }))) {
                throw new SsoError('internal', 'The account changed while signing in; try again.')
              }
              recovered = true
            }
          } else {
            if (!conn.jitProvisioning) throw new SsoError('not_provisioned', 'No account exists and automatic provisioning is off.')
            assertJitAvailable(rt)
            userId = (await createExternalUser(tx, { email: id.email, name: id.name, now: id.now })).id
            provisioned = 'account'
          }
          await tx.insert(ssoIdentities).values({
            id: newId('ssi'),
            connectionId: conn.id,
            userId,
            issuer: id.issuer,
            subject: id.subject,
            email: id.email,
            createdAt: id.now,
            lastLoginAt: id.now,
          })
        } else {
          await tx.update(ssoIdentities).set({ email: id.email, lastLoginAt: id.now }).where(eq(ssoIdentities.id, link!.id))
        }
        if (!(await getMembershipRole(tx, userId, conn.workspaceId))) {
          if (!conn.jitProvisioning) throw new SsoError('not_provisioned', 'The user is not a member and automatic provisioning is off.')
          assertJitAvailable(rt)
          // An admin removed this person explicitly: only an accepted invitation re-admits them (#209).
          const [removal] = await tx
            .select({ removedAt: teamMemberRemovals.removedAt })
            .from(teamMemberRemovals)
            .where(and(eq(teamMemberRemovals.workspaceId, conn.workspaceId), eq(teamMemberRemovals.userId, userId)))
            .limit(1)
          if (removal) throw new SsoError('not_provisioned', 'You were removed from this workspace. Ask a workspace admin to invite you again.')
          const seats = await seatUsage(tx, ent, id.now)
          if (seats.limit !== null && seats.used + 1 > seats.limit) {
            throw new SsoError('seat_limit', `All ${seats.limit} seats of the workspace are in use.`)
          }
          await addMembership(tx, { workspaceId: conn.workspaceId, userId, role: conn.defaultRole, now: id.now })
          if (provisioned === 'none') provisioned = 'membership'
        }
        return { userId, provisioned, recovered }
      })
    } catch (err) {
      const raced = isUniqueViolation(err) || (err instanceof AppError && (err.code === 'email_taken' || err.code === 'conflict'))
      if (attempt === 0 && raced) continue
      throw err
    }
  }
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if (/UNIQUE constraint failed|unique constraint|duplicate key/i.test(String((e as { message?: unknown }).message ?? ''))) return true
  }
  return false
}
