import type { WorkspaceRole } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import type { Context, MiddlewareHandler } from 'hono'
import { getCookie } from 'hono/cookie'
import type { AppEnv, AuthContext, Deps } from '../../platform/context'
import type { EnvelopeAccess } from '../../platform/hooks'
import { timingSafeEqual } from '../../platform/crypto'
import { AppError } from '../../platform/errors'
import { envelopes } from '../envelopes/schema'
import { getMembershipRole, roleSatisfies, type WorkspaceNeed } from '../workspaces/service'
import { SESSION_COOKIE, setSessionCookie } from './cookies'
import { resolveSession } from './service'

// Authn/authz for every server module (docs/ARCHITECTURE.md §8, board decision backend:auth-middleware).
//
//   const auth = requireAuth(c)                          // 401 if anonymous; CSRF on mutations
//   r.use(requireUser())                                 // same, for a whole router
//   const env = await loadEnvelopeFor(c, id, 'write')    // envelope row or 404 (foreign ids never leak)
//   const { role } = await requireWorkspaceRole(c, wsId, 'admin')
//   assertSameOrigin(c)                                  // token-authorized POSTs (signer endpoints)

export { SESSION_COOKIE }

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Runs on every /api request: resolves the qs_session cookie to c.var.auth (or leaves it null).
 * Slides the session expiry (at most hourly) and re-sends the cookie when it does.
 * Never rejects by itself; use requireAuth()/requireUser() on protected routes.
 */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE)
  // Real tokens are 43 chars of base64url; anything else cannot match and is not worth a query.
  if (token && token.length >= 32 && token.length <= 128 && /^[A-Za-z0-9_-]+$/.test(token)) {
    const resolved = await resolveSession(c.get('deps'), token)
    if (resolved) {
      const { session, user, role } = resolved
      c.set('auth', {
        userId: user.id,
        email: user.email,
        name: user.name,
        isInstanceAdmin: user.isInstanceAdmin,
        sessionId: session.id,
        csrfToken: session.csrfToken,
        apiKeyId: null,
        workspaceId: session.activeWorkspaceId,
        role,
      })
      if (resolved.refreshed) setSessionCookie(c, token)
    }
  }
  await next()
}

/** Origin must equal APP_URL's origin; if absent, Sec-Fetch-Site must be same-origin. Else 403 csrf_failed. */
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

/** Middleware form of requireAuth, for whole routers: `router.use(requireUser())`, then `c.get('auth')!`. */
export function requireUser(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    requireAuth(c)
    await next()
  }
}

/**
 * Require the caller's membership in `workspaceId` with at least `need`:
 * read = any member, write = owner|admin|member, admin = owner|admin.
 * Not a member (or an API key bound to another workspace) => 404 not_found; member without the role => 403 forbidden.
 */
export async function requireWorkspaceRole(
  c: Context<AppEnv>,
  workspaceId: string,
  need: WorkspaceNeed,
): Promise<{ auth: AuthContext; role: WorkspaceRole }> {
  const auth = requireAuth(c)
  const notFound = new AppError('not_found', 'Not found.')
  if (auth.apiKeyId && workspaceId !== auth.workspaceId) throw notFound
  const role = workspaceId === auth.workspaceId ? auth.role : await getMembershipRole(c.get('deps').db, auth.userId, workspaceId)
  if (!role) throw notFound
  if (!roleSatisfies(role, need)) throw new AppError('forbidden', 'Your role in this workspace does not allow this.')
  return { auth, role }
}

export type EnvelopeRow = typeof envelopes.$inferSelect

/**
 * Load an envelope the caller may access (any workspace they belong to), or throw 404 not_found.
 * 'write' requires owner|admin|member in the envelope's workspace (a viewer gets 403 forbidden).
 * State checks (draft-only edits, etc.) stay with the caller.
 */
export async function loadEnvelopeFor(c: Context<AppEnv>, envelopeId: string, need: 'read' | 'write'): Promise<EnvelopeRow> {
  requireAuth(c)
  const notFound = new AppError('not_found', 'Envelope not found.')
  if (!envelopeId || envelopeId.length > 64) throw notFound
  const [env] = await c.get('deps').db.select().from(envelopes).where(eq(envelopes.id, envelopeId)).limit(1)
  if (!env) throw notFound
  let auth: AuthContext
  let role: WorkspaceRole
  try {
    ;({ auth, role } = await requireWorkspaceRole(c, env.workspaceId, need))
  } catch (err) {
    if (err instanceof AppError && err.code === 'not_found') throw notFound
    throw err
  }
  // Team envelope sharing (ee hook): a member may be limited to envelopes they created.
  if (env.createdBy !== auth.userId) {
    const access = await envelopeAccessFor(c.get('deps'), { workspaceId: env.workspaceId, userId: auth.userId, role })
    if (!access.seeAll) throw notFound
    if (need === 'write' && !access.editAll) throw new AppError('forbidden', 'Only the sender or a workspace admin can change this envelope.')
  }
  return env
}

const FULL_ACCESS: EnvelopeAccess = { seeAll: true, editAll: true }
/** Without the policy provider the stored team sharing setting can't be read: members fall back to own-only. */
const MEMBER_FAIL_CLOSED: EnvelopeAccess = { seeAll: false, editAll: false }
/** Viewers read all envelopes under every team setting, so that much is safe without the provider. */
const VIEWER_READ_ONLY: EnvelopeAccess = { seeAll: true, editAll: false }

/**
 * What the caller may do with envelopes of `workspaceId` that others created (hooks.envelopeAccess, ee teams).
 * Owners/admins always get full access. Use it for lists: `if (!a.seeAll) filter createdBy`.
 * With no hook (ee disabled on a database that has team members) this fails closed: members see only their own
 * envelopes and viewers stay read-only, so a persisted own-only/read-only sharing setting is never widened.
 */
export async function envelopeAccessFor(
  deps: Pick<Deps, 'hooks'>,
  input: { workspaceId: string; userId: string; role: WorkspaceRole },
): Promise<EnvelopeAccess> {
  if (input.role === 'owner' || input.role === 'admin') return FULL_ACCESS
  if (!deps.hooks.envelopeAccess) return input.role === 'viewer' ? VIEWER_READ_ONLY : MEMBER_FAIL_CLOSED
  return deps.hooks.envelopeAccess(input)
}
