import type { Context, MiddlewareHandler } from 'hono'
import type { AppEnv, AuthContext } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { requireAuth } from '../auth/middleware'
import { entitlementsFor } from '../entitlements/service'
import { authenticateApiKey, countApiRequest, secondsUntilUtcMidnight } from './service'

// Bearer API-key authentication (docs/ARCHITECTURE.md §8, task #41). Mounted on /api/* right after the
// cookie sessionMiddleware. A request that carries an Authorization header is authenticated by it alone:
// a bad or revoked key is 401 even if a session cookie is also present. API-key requests skip CSRF
// (assertCsrf checks auth.apiKeyId) and are counted against the plan's api_requests_per_day.

const BEARER_RE = /^Bearer\s+(\S+)\s*$/i

export const apiKeyMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header('authorization')
  if (header === undefined) return next()

  const unauthenticated = () =>
    new AppError('unauthenticated', 'The API key is missing, malformed or revoked.', undefined, {
      'WWW-Authenticate': 'Bearer realm="quillsign"',
    })
  const secret = BEARER_RE.exec(header)?.[1]
  if (!secret) throw unauthenticated()

  const deps = c.get('deps')
  const principal = await authenticateApiKey(deps, secret)
  if (!principal) throw unauthenticated()

  const auth: AuthContext = {
    userId: principal.userId,
    email: principal.email,
    name: principal.name,
    isInstanceAdmin: principal.isInstanceAdmin,
    sessionId: null,
    csrfToken: null,
    apiKeyId: principal.keyId,
    workspaceId: principal.workspaceId,
    role: principal.role,
  }
  c.set('auth', auth)

  const limit = (await entitlementsFor(deps, principal.workspaceId)).limit('api_requests_per_day')
  const used = await countApiRequest(deps, principal.workspaceId)
  if (limit !== null) {
    c.header('X-RateLimit-Limit', String(limit))
    c.header('X-RateLimit-Remaining', String(Math.max(0, limit - used)))
    if (used > limit) {
      throw new AppError('rate_limited', `This workspace has used its ${limit} API requests for today.`, undefined, {
        'Retry-After': String(secondsUntilUtcMidnight(deps.clock())),
      })
    }
  }
  return next()
}

/**
 * Like requireAuth, but refuses API keys (403 forbidden). For endpoints that must stay interactive:
 * managing API keys, password and account changes.
 */
export function requireSessionAuth(c: Context<AppEnv>): AuthContext {
  const auth = requireAuth(c)
  if (auth.apiKeyId || !auth.sessionId) throw new AppError('forbidden', 'This action requires signing in; API keys cannot perform it.')
  return auth
}
