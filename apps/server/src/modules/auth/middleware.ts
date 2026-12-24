import { and, eq, gt } from 'drizzle-orm'
import type { Context, MiddlewareHandler } from 'hono'
import { getCookie } from 'hono/cookie'
import type { AppEnv, AuthContext } from '../../platform/context'
import { sha256HexSync, timingSafeEqual } from '../../platform/crypto'
import { AppError } from '../../platform/errors'
import { memberships } from '../workspaces/schema'
import { sessions, users } from './schema'

// Session + CSRF middleware skeleton (docs/ARCHITECTURE.md §8). Owner: auth (task #4) completes it:
// sliding refresh of last_seen_at/expires_at, API-key Bearer auth (#41), loadEnvelopeFor().

export const SESSION_COOKIE = 'qs_session'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Runs on every /api request: resolves the qs_session cookie to c.var.auth (or leaves it null).
 * Never rejects by itself; use requireUser() on protected routes.
 */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token && token.length <= 128) {
    const { db, clock } = c.get('deps')
    const now = clock()
    const rows = await db
      .select({ session: sessions, user: users, role: memberships.role })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.workspaceId, sessions.activeWorkspaceId)))
      .where(and(eq(sessions.id, sha256HexSync(token)), gt(sessions.expiresAt, now)))
      .limit(1)
    const row = rows[0]
    if (row) {
      c.set('auth', {
        userId: row.user.id,
        email: row.user.email,
        name: row.user.name,
        isInstanceAdmin: row.user.isInstanceAdmin,
        sessionId: row.session.id,
        csrfToken: row.session.csrfToken,
        apiKeyId: null,
        workspaceId: row.session.activeWorkspaceId,
        role: row.role,
      })
    }
  }
  await next()
}

/** Origin must equal APP_URL's origin; if absent, Sec-Fetch-Site must be same-origin. */
export function assertSameOrigin(c: Context<AppEnv>): void {
  const origin = c.req.header('origin')
  const ok = origin ? origin === c.get('deps').config.appOrigin : c.req.header('sec-fetch-site') === 'same-origin'
  if (!ok) throw new AppError('csrf_failed', 'This request did not come from Quillsign.')
}

/** CSRF for cookie-authenticated mutations: X-CSRF-Token header + Origin check. API keys skip it. */
export function assertCsrf(c: Context<AppEnv>, auth: AuthContext): void {
  if (SAFE_METHODS.has(c.req.method) || auth.apiKeyId) return
  const header = c.req.header('x-csrf-token') ?? ''
  if (!auth.csrfToken || !timingSafeEqual(header, auth.csrfToken)) {
    throw new AppError('csrf_failed', 'Your session token is missing or out of date. Reload the page and try again.')
  }
  assertSameOrigin(c)
}

/** Require a signed-in user (session or API key); enforces CSRF on mutations. Returns the auth context. */
export function requireAuth(c: Context<AppEnv>): AuthContext {
  const auth = c.get('auth')
  if (!auth) throw new AppError('unauthenticated', 'Please sign in to continue.')
  assertCsrf(c, auth)
  return auth
}

/** Middleware form of requireAuth, for whole routers: `router.use(requireUser())`. */
export function requireUser(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    requireAuth(c)
    await next()
  }
}
