import { newId, randomToken, type AuthSession, type User } from '@quillsign/core'
import { and, eq, isNull, lt, ne } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { burnPasswordCheck, hashPassword, sha256HexSync, verifyPassword } from '../../platform/crypto'
import type { Db, Tx } from '../../platform/db'
import { AppError, validationFailed } from '../../platform/errors'
import { createWorkspace, defaultWorkspaceFor, getMembershipRole, listWorkspacesForUser, personalWorkspaceName } from '../workspaces/service'
import { assertBootstrapAllowed, consumeBootstrapToken } from './bootstrap'
import { passwordResetMail, verifyEmailMail } from './mail'
import { emailVerificationTokens, passwordResetTokens, sessions, users } from './schema'

// Accounts, sessions and emailed tokens (docs/ARCHITECTURE.md §8, §10.2). No Hono types here.

// `hooks` is optional so callers with partial deps keep working; when present, hooks.passwordAuthPolicy applies.
export type AuthDeps = Pick<Deps, 'db' | 'config' | 'clock' | 'mailer' | 'log'> & Partial<Pick<Deps, 'hooks'>>
export type UserRow = typeof users.$inferSelect
export type SessionRow = typeof sessions.$inferSelect

export interface ClientMeta {
  ip: string | null
  userAgent: string | null
}

/** A new or refreshed session: `token` is the raw cookie value (never stored). */
export interface IssuedSession {
  token: string
  session: SessionRow
  authSession: AuthSession
}

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** Sliding sessions: last_seen_at/expires_at are refreshed at most this often. */
export const SESSION_REFRESH_MS = HOUR
export const RESET_TOKEN_TTL_MS = HOUR
export const VERIFY_TOKEN_TTL_MS = 7 * DAY
/** Expired emailed tokens are kept this long so late clicks still get "expired" rather than "invalid". */
const TOKEN_RETENTION_MS = 30 * DAY

const INVALID_LOGIN = 'Email or password is incorrect.'

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    emailVerified: row.emailVerifiedAt !== null,
    isInstanceAdmin: row.isInstanceAdmin,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function buildAuthSession(db: Db | Tx, user: UserRow, activeWorkspaceId: string, csrfToken: string): Promise<AuthSession> {
  return { user: toUser(user), workspaces: await listWorkspacesForUser(db, user.id), activeWorkspaceId, csrfToken }
}

async function getUser(db: Db | Tx, userId: string): Promise<UserRow> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!user) throw new AppError('unauthenticated', 'Please sign in to continue.')
  return user
}

/** True when the user's stored password hash is still the one the caller verified (task #224). */
async function passwordHashUnchanged(db: Db | Tx, user: UserRow): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash)))
    .limit(1)
  return rows.length > 0
}

function samePassword(password: string, email: string) {
  if (password.trim().toLowerCase() === email) {
    throw validationFailed([{ path: 'password', message: 'Your password cannot be your email address.' }])
  }
}

// ---------------------------------------------------------------- sessions

async function insertSession(
  db: Db | Tx,
  deps: AuthDeps,
  input: { userId: string; workspaceId: string; meta: ClientMeta },
): Promise<{ token: string; session: SessionRow }> {
  const now = deps.clock()
  const token = randomToken()
  const session: SessionRow = {
    id: sha256HexSync(token),
    userId: input.userId,
    activeWorkspaceId: input.workspaceId,
    csrfToken: randomToken(),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + deps.config.sessionTtlDays * DAY),
    ip: input.meta.ip?.slice(0, 64) ?? null,
    userAgent: input.meta.userAgent?.slice(0, 512) ?? null,
  }
  await db.insert(sessions).values(session)
  return { token, session }
}

/** Start a session for a user in their default (personal) workspace. */
async function startSession(db: Db | Tx, deps: AuthDeps, user: UserRow, meta: ClientMeta): Promise<IssuedSession> {
  const ws = await defaultWorkspaceFor(db, user.id)
  if (!ws) throw new AppError('internal', 'This account has no workspace.')
  const { token, session } = await insertSession(db, deps, { userId: user.id, workspaceId: ws.id, meta })
  return { token, session, authSession: await buildAuthSession(db, user, ws.id, session.csrfToken) }
}

/**
 * Start a session for a member in a given workspace (ee SSO callback, task #99). The caller has already
 * authenticated the user; set the cookie with setSessionCookie(c, issued.token).
 */
export async function issueSession(deps: AuthDeps, userId: string, workspaceId: string, meta: ClientMeta): Promise<IssuedSession> {
  const user = await getUser(deps.db, userId)
  if (!(await getMembershipRole(deps.db, userId, workspaceId))) throw new AppError('not_found', 'Workspace not found.')
  const { token, session } = await insertSession(deps.db, deps, { userId, workspaceId, meta })
  return { token, session, authSession: await buildAuthSession(deps.db, user, workspaceId, session.csrfToken) }
}

/**
 * Create an account that signs in through an identity provider (ee SSO just-in-time provisioning, task #99):
 * confirmed email, an unusable random password (a reset can set one unless SSO is enforced) and a personal
 * workspace, like every account. Runs in the caller's transaction. Throws email_taken on a duplicate email.
 */
export async function createExternalUser(tx: Db | Tx, input: { email: string; name: string; now: Date }): Promise<UserRow> {
  const user: UserRow = {
    id: newId('usr'),
    email: input.email,
    name: input.name,
    passwordHash: await hashPassword(randomToken()),
    emailVerifiedAt: input.now,
    isInstanceAdmin: false,
    deletedAt: null,
    createdAt: input.now,
    updatedAt: input.now,
  }
  try {
    await tx.insert(users).values(user)
  } catch (err) {
    if (isUniqueViolation(err)) throw emailTaken()
    throw err
  }
  await createWorkspace(tx, { userId: user.id, name: personalWorkspaceName(user.name), kind: 'personal', now: input.now })
  return user
}

/** 403 forbidden {reason:'sso_required', ssoStartPath} when the ee SSO policy requires SSO for this email. */
async function assertPasswordAuthAllowed(deps: AuthDeps, email: string): Promise<void> {
  const block = await deps.hooks?.passwordAuthPolicy?.(email)
  if (block) throw new AppError('forbidden', block.message, { reason: 'sso_required', ssoStartPath: block.ssoStartPath })
}

export interface ResolvedSession {
  session: SessionRow
  user: UserRow
  role: NonNullable<Awaited<ReturnType<typeof getMembershipRole>>>
  /** True when expires_at was slid forward: the caller should re-send the cookie. */
  refreshed: boolean
}

/**
 * Look up a raw cookie token. Returns null for unknown/expired sessions. Slides the expiry at most
 * once per SESSION_REFRESH_MS and repairs a session whose active workspace membership is gone.
 */
export async function resolveSession(deps: AuthDeps, token: string): Promise<ResolvedSession | null> {
  const now = deps.clock()
  const [row] = await deps.db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, sha256HexSync(token)))
    .limit(1)
  if (!row) return null
  let { session } = row
  if (session.expiresAt.getTime() <= now.getTime()) {
    await deps.db.delete(sessions).where(eq(sessions.id, session.id))
    return null
  }

  let role = await getMembershipRole(deps.db, row.user.id, session.activeWorkspaceId)
  const patch: Partial<SessionRow> = {}
  if (!role) {
    const ws = await defaultWorkspaceFor(deps.db, row.user.id)
    if (!ws) return null
    role = ws.role
    patch.activeWorkspaceId = ws.id
  }
  const refreshed = now.getTime() - session.lastSeenAt.getTime() >= SESSION_REFRESH_MS
  if (refreshed) {
    patch.lastSeenAt = now
    patch.expiresAt = new Date(now.getTime() + deps.config.sessionTtlDays * DAY)
  }
  if (Object.keys(patch).length) {
    await deps.db.update(sessions).set(patch).where(eq(sessions.id, session.id))
    session = { ...session, ...patch }
  }
  return { session, user: row.user, role, refreshed }
}

export async function deleteSession(deps: AuthDeps, sessionId: string): Promise<void> {
  await deps.db.delete(sessions).where(eq(sessions.id, sessionId))
}

/** The AuthSession for an existing session (GET /me, PATCH /me, workspace switch). */
export async function authSessionFor(deps: AuthDeps, userId: string, workspaceId: string, csrfToken: string): Promise<AuthSession> {
  return buildAuthSession(deps.db, await getUser(deps.db, userId), workspaceId, csrfToken)
}

/**
 * An API key is bound to one workspace (task #90): it must not reveal the creator's other memberships.
 * Session callers get every workspace; key callers get only the bound one.
 */
export function scopeWorkspacesForCaller<T extends { id: string }>(items: T[], caller: { apiKeyId: string | null; workspaceId: string }): T[] {
  return caller.apiKeyId ? items.filter((w) => w.id === caller.workspaceId) : items
}

/** Switch a session's active workspace. Not a member => 404 (foreign ids never leak). */
export async function activateWorkspace(deps: AuthDeps, sessionId: string, userId: string, workspaceId: string) {
  const role = await getMembershipRole(deps.db, userId, workspaceId)
  if (!role) throw new AppError('not_found', 'Workspace not found.')
  await deps.db.update(sessions).set({ activeWorkspaceId: workspaceId }).where(eq(sessions.id, sessionId))
}

// ---------------------------------------------------------------- signup / login

export async function signup(
  deps: AuthDeps,
  input: { name: string; email: string; password: string; adminBootstrapToken?: string },
  meta: ClientMeta,
): Promise<IssuedSession> {
  samePassword(input.password, input.email)
  await assertPasswordAuthAllowed(deps, input.email)
  // A supplied setup token must be valid: fail fast rather than create a plain account the operator didn't mean.
  if (input.adminBootstrapToken !== undefined) await assertBootstrapAllowed(deps, deps.db, input.adminBootstrapToken)
  const [existing] = await deps.db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
  if (existing) throw emailTaken()
  const passwordHash = await hashPassword(input.password)
  const now = deps.clock()
  const verifyToken = randomToken()

  let issued: IssuedSession
  try {
    issued = await deps.db.transaction(async (tx) => {
      // Self-host: only an operator-provisioned setup token makes an account instance admin (task #94);
      // re-checked inside the write transaction so two redemptions cannot both win.
      const makeAdmin = input.adminBootstrapToken !== undefined
      if (makeAdmin) await assertBootstrapAllowed(deps, tx, input.adminBootstrapToken!)
      const user: UserRow = {
        id: newId('usr'),
        email: input.email,
        name: input.name,
        passwordHash,
        emailVerifiedAt: null,
        isInstanceAdmin: makeAdmin,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      }
      await tx.insert(users).values(user)
      await createWorkspace(tx, { userId: user.id, name: personalWorkspaceName(user.name), kind: 'personal', now })
      await tx.insert(emailVerificationTokens).values({
        id: sha256HexSync(verifyToken),
        userId: user.id,
        expiresAt: new Date(now.getTime() + VERIFY_TOKEN_TTL_MS),
        usedAt: null,
        createdAt: now,
      })
      return startSession(tx, deps, user, meta)
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw emailTaken()
    throw err
  }

  const u = issued.authSession.user
  if (u.isInstanceAdmin) {
    consumeBootstrapToken(deps)
    deps.log.info('instance administrator created', { userId: u.id })
  }
  await sendSafely(deps, verifyEmailMail(deps.config, { userId: u.id, email: u.email, name: u.name }, verifyToken))
  return issued
}

export async function login(deps: AuthDeps, input: { email: string; password: string }, meta: ClientMeta): Promise<IssuedSession> {
  await assertPasswordAuthAllowed(deps, input.email)
  const [user] = await deps.db.select().from(users).where(eq(users.email, input.email)).limit(1)
  if (!user) {
    await burnPasswordCheck(input.password)
    throw new AppError('unauthenticated', INVALID_LOGIN)
  }
  if (!(await verifyPassword(input.password, user.passwordHash))) throw new AppError('unauthenticated', INVALID_LOGIN)
  return deps.db.transaction(async (tx) => {
    // Task #224: the credential may have been replaced (SSO recovery, reset) while the hash was being checked.
    if (!(await passwordHashUnchanged(tx, user))) throw new AppError('unauthenticated', INVALID_LOGIN)
    return startSession(tx, deps, user, meta)
  })
}

// ---------------------------------------------------------------- password reset

/** Always resolves (no account enumeration). Sends a reset link when the account exists. */
export async function requestPasswordReset(deps: AuthDeps, email: string): Promise<void> {
  await assertPasswordAuthAllowed(deps, email)
  const [user] = await deps.db.select().from(users).where(eq(users.email, email)).limit(1)
  if (!user) return
  const now = deps.clock()
  const token = randomToken()
  await deps.db.insert(passwordResetTokens).values({
    id: sha256HexSync(token),
    userId: user.id,
    expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
    usedAt: null,
    createdAt: now,
  })
  await sendSafely(deps, passwordResetMail(deps.config, { userId: user.id, email: user.email, name: user.name }, token))
}

/** Set a new password from an emailed token; revokes every session and signs in fresh. */
export async function confirmPasswordReset(
  deps: AuthDeps,
  input: { token: string; password: string },
  meta: ClientMeta,
): Promise<IssuedSession> {
  const now = deps.clock()
  const tokenRow = await findEmailToken(deps.db, passwordResetTokens, input.token, now, 'This reset link is not valid. Request a new one.')
  const user = await getUser(deps.db, tokenRow.userId)
  await assertPasswordAuthAllowed(deps, user.email)
  samePassword(input.password, user.email)
  const passwordHash = await hashPassword(input.password)

  return deps.db.transaction(async (tx) => {
    // Single use: the guarded update makes a concurrent second use fail.
    const used = await tx
      .update(passwordResetTokens)
      .set({ usedAt: now })
      .where(and(eq(passwordResetTokens.id, tokenRow.id), isNull(passwordResetTokens.usedAt)))
      .returning({ id: passwordResetTokens.id })
    if (!used.length) throw new AppError('token_invalid', 'This reset link was already used. Request a new one.')
    // Every other outstanding reset link for this account stops working too.
    await tx
      .update(passwordResetTokens)
      .set({ usedAt: now })
      .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)))
    const updated: UserRow = { ...user, passwordHash, updatedAt: now, emailVerifiedAt: user.emailVerifiedAt ?? now }
    await tx
      .update(users)
      .set({ passwordHash, updatedAt: now, emailVerifiedAt: updated.emailVerifiedAt })
      .where(eq(users.id, user.id))
    await tx.delete(sessions).where(eq(sessions.userId, user.id))
    return startSession(tx, deps, updated, meta)
  })
}

// ---------------------------------------------------------------- email verification

export async function verifyEmail(deps: AuthDeps, token: string): Promise<void> {
  const now = deps.clock()
  const [row] = await deps.db
    .select({ token: emailVerificationTokens, verifiedAt: users.emailVerifiedAt })
    .from(emailVerificationTokens)
    .innerJoin(users, eq(users.id, emailVerificationTokens.userId))
    .where(eq(emailVerificationTokens.id, sha256HexSync(token)))
    .limit(1)
  const invalid = 'This confirmation link is not valid. Sign in and send a new one from settings.'
  if (!row) throw new AppError('token_invalid', invalid)
  // A second click on an already-used link is harmless: the address is confirmed.
  if (row.token.usedAt) {
    if (row.verifiedAt) return
    throw new AppError('token_invalid', invalid)
  }
  if (row.token.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('token_expired', 'This confirmation link has expired. Sign in and send a new one from settings.')
  }
  await deps.db.transaction(async (tx) => {
    await tx.update(emailVerificationTokens).set({ usedAt: now }).where(eq(emailVerificationTokens.id, row.token.id))
    if (!row.verifiedAt) await tx.update(users).set({ emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, row.token.userId))
  })
}

/** Send a fresh verification link unless the address is already confirmed. */
export async function resendVerification(deps: AuthDeps, userId: string): Promise<void> {
  const user = await getUser(deps.db, userId)
  if (user.emailVerifiedAt) return
  const now = deps.clock()
  const token = randomToken()
  await deps.db.insert(emailVerificationTokens).values({
    id: sha256HexSync(token),
    userId,
    expiresAt: new Date(now.getTime() + VERIFY_TOKEN_TTL_MS),
    usedAt: null,
    createdAt: now,
  })
  await sendSafely(deps, verifyEmailMail(deps.config, { userId, email: user.email, name: user.name }, token))
}

/**
 * Cloud mode only lets verified accounts send envelopes (docs/ARCHITECTURE.md §8). Envelopes calls this at
 * send: `await assertCanSendAsUser(deps, auth.userId)`; self-host never blocks. 403 forbidden otherwise.
 */
export async function assertCanSendAsUser(deps: Pick<Deps, 'db' | 'config'>, userId: string): Promise<void> {
  if (deps.config.mode !== 'cloud') return
  const [row] = await deps.db.select({ verifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, userId)).limit(1)
  if (!row?.verifiedAt) {
    throw new AppError('forbidden', 'Confirm your email address before sending documents. We sent you a link when you signed up.')
  }
}

// ---------------------------------------------------------------- profile

export async function updateProfile(deps: AuthDeps, userId: string, input: { name?: string }): Promise<void> {
  if (input.name === undefined) return
  await deps.db.update(users).set({ name: input.name, updatedAt: deps.clock() }).where(eq(users.id, userId))
}

/** Change password; revokes every other session (keeps `keepSessionId`, the caller's own). */
export async function changePassword(
  deps: AuthDeps,
  input: { userId: string; currentPassword: string; newPassword: string; keepSessionId: string | null },
): Promise<void> {
  const user = await getUser(deps.db, input.userId)
  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw validationFailed([{ path: 'currentPassword', message: 'Your current password is incorrect.' }], 'Your current password is incorrect.')
  }
  samePassword(input.newPassword, user.email)
  const passwordHash = await hashPassword(input.newPassword)
  const now = deps.clock()
  await deps.db.transaction(async (tx) => {
    // Task #224: only replace the credential that was verified; a concurrent recovery or reset wins.
    const changed = await tx
      .update(users)
      .set({ passwordHash, updatedAt: now })
      .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash)))
      .returning({ id: users.id })
    if (!changed.length) {
      throw validationFailed([{ path: 'currentPassword', message: 'Your current password is incorrect.' }], 'Your current password is incorrect.')
    }
    await tx
      .delete(sessions)
      .where(input.keepSessionId ? and(eq(sessions.userId, user.id), ne(sessions.id, input.keepSessionId)) : eq(sessions.userId, user.id))
    await tx.update(passwordResetTokens).set({ usedAt: now }).where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)))
  })
}

// ---------------------------------------------------------------- housekeeping

/** Delete expired sessions and long-expired emailed tokens (run by the auth cleanup job). */
export async function purgeExpired(deps: Pick<Deps, 'db' | 'clock'>): Promise<void> {
  const now = deps.clock()
  const cutoff = new Date(now.getTime() - TOKEN_RETENTION_MS)
  await deps.db.delete(sessions).where(lt(sessions.expiresAt, now))
  await deps.db.delete(passwordResetTokens).where(lt(passwordResetTokens.expiresAt, cutoff))
  await deps.db.delete(emailVerificationTokens).where(lt(emailVerificationTokens.expiresAt, cutoff))
}

// ---------------------------------------------------------------- helpers

type EmailTokenTable = typeof passwordResetTokens | typeof emailVerificationTokens

async function findEmailToken(db: Db | Tx, table: EmailTokenTable, token: string, now: Date, invalidMessage: string) {
  const [row] = await db.select().from(table).where(eq(table.id, sha256HexSync(token))).limit(1)
  if (!row || row.usedAt) throw new AppError('token_invalid', invalidMessage)
  if (row.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('token_expired', 'This link has expired. Request a new one.')
  }
  return row
}

function emailTaken() {
  return new AppError('email_taken', 'An account with this email already exists. Sign in instead.')
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const msg = String((e as { message?: unknown }).message ?? '')
    if (/UNIQUE constraint failed|unique constraint|duplicate key/i.test(msg)) return true
  }
  return false
}

/**
 * Account emails never fail the request (the user can ask for another link), but failures are logged.
 * Tests (NODE_ENV=test) and the outbox wait for delivery so the mail is readable right after the call.
 */
async function sendSafely(deps: AuthDeps, msg: Parameters<AuthDeps['mailer']['send']>[0]): Promise<void> {
  const send = deps.mailer.send(msg).catch((err: unknown) => {
    deps.log.error('account email failed', { kind: msg.meta.kind, userId: msg.meta.userId, err })
  })
  if (deps.config.nodeEnv === 'test' || deps.config.mailDriver === 'outbox') await send
}
