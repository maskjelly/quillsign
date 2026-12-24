import {
  AppError,
  assertSameOrigin,
  createRouter,
  issueSession,
  orgActorFor,
  orgRequestMeta,
  parseJson,
  rateLimit,
  requireFeature,
  requireSessionAuth,
  setSessionCookie,
  type AppEnv,
  type AuthContext,
} from '@quillsign/server/plugin-api'
import { randomToken } from '@quillsign/core'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { SSO_DEFAULT_ROLES, SsoError, type SsoErrorCode } from './provider'
import * as sso from './service'
import type { SsoConnectionResponse, SsoDiscoverResponse } from './types'

// SSO API (task #99). Admin routes act on the caller's ACTIVE workspace (owner/admin, signed-in session).
//   GET    /api/ee/sso/connection                         connection + redirect URI (readable without the entitlement)
//   PUT    /api/ee/sso/connection                         create/update (runs OIDC discovery)        [sso]
//   DELETE /api/ee/sso/connection
//   POST   /api/ee/sso/connection/domains {domain}                                                    [sso]
//   POST   /api/ee/sso/connection/domains/:domain/verify {method?: 'dns'|'instance_admin'}            [sso]
//   DELETE /api/ee/sso/connection/domains/:domain
// Public (browser):
//   POST   /api/ee/sso/discover {email}             -> SsoDiscoverResponse (login page: offer/require SSO)
//   GET    /api/ee/sso/start?connection=ssc_…|email=…&returnTo=/path   302 to the IdP
//   GET    /api/ee/sso/callback?code&state          302 to returnTo with a session, or /login?sso_error=<code>
// SAML (later) needs POST /callback (HTTP-POST binding). Its cross-site POST does not carry the SameSite=Lax
// qs_sso cookie, so SAML must bind the browser another way (SameSite=None cookie, or a first-party bounce page).

export const BROWSER_COOKIE = 'qs_sso'
const BROWSER_COOKIE_PATH = '/api/ee/sso'
const MINUTE = 60_000

export const domainSchema = z.object({ domain: z.string().trim().min(1).max(253) }).strict()
export const verifySchema = z.object({ method: z.enum(['dns', 'instance_admin']).default('dns') }).strict()
export const discoverSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict()
export const connectionSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    issuer: z.string().trim().min(1).max(500),
    clientId: z.string().trim().min(1).max(255),
    clientSecret: z.string().min(1).max(2048).optional(),
    scopes: z
      .array(z.string().regex(/^[\x21\x23-\x5b\x5d-\x7e]{1,64}$/, 'Scopes are single words without spaces or quotes.'))
      .max(20)
      .optional(),
    enabled: z.boolean().optional(),
    enforce: z.boolean().optional(),
    jitProvisioning: z.boolean().optional(),
    defaultRole: z.enum(SSO_DEFAULT_ROLES).optional(),
  })
  .strict()

function adminActor(c: Context<AppEnv>): sso.AdminActor {
  const auth: AuthContext = requireSessionAuth(c)
  if (auth.role !== 'owner' && auth.role !== 'admin') {
    throw new AppError('forbidden', 'Only workspace owners and admins can manage single sign-on.')
  }
  return { userId: auth.userId, workspaceId: auth.workspaceId, actor: orgActorFor(auth), meta: orgRequestMeta(c), isInstanceAdmin: auth.isInstanceAdmin }
}

const noStore = (c: Context<AppEnv>) => c.header('Cache-Control', 'private, no-store')

export function ssoRoutes(rt: sso.SsoRuntime) {
  const r = createRouter()
  const config = rt.deps.config

  // ------------------------------------------------------------ admin

  r.get('/connection', async (c) => {
    const a = adminActor(c)
    noStore(c)
    return c.json<SsoConnectionResponse>(await sso.connectionResponse(rt, a.workspaceId))
  })

  r.put('/connection', requireFeature('sso'), async (c) => {
    const a = adminActor(c)
    const body = await parseJson(c, connectionSchema)
    return c.json<SsoConnectionResponse>(await sso.saveConnection(rt, a, body))
  })

  r.delete('/connection', async (c) => {
    await sso.deleteConnection(rt, adminActor(c))
    return c.body(null, 204)
  })

  r.post('/connection/domains', requireFeature('sso'), async (c) => {
    const a = adminActor(c)
    const { domain } = await parseJson(c, domainSchema)
    return c.json<SsoConnectionResponse>(await sso.addDomain(rt, a, domain), 201)
  })

  r.post(
    '/connection/domains/:domain/verify',
    requireFeature('sso'),
    rateLimit({ name: 'ssoVerifyDomain', limit: 20, windowMs: 10 * MINUTE }),
    async (c) => {
      const a = adminActor(c)
      const { method } = await parseJson(c, verifySchema)
      return c.json<SsoConnectionResponse>(await sso.verifyDomain(rt, a, c.req.param('domain'), method))
    },
  )

  r.delete('/connection/domains/:domain', async (c) => {
    const a = adminActor(c)
    return c.json<SsoConnectionResponse>(await sso.removeDomain(rt, a, c.req.param('domain')))
  })

  // ------------------------------------------------------------ public

  r.post('/discover', rateLimit({ name: 'ssoDiscover', limit: 30, windowMs: MINUTE }), async (c) => {
    assertSameOrigin(c)
    const { email } = await parseJson(c, discoverSchema)
    noStore(c)
    return c.json<SsoDiscoverResponse>(await sso.discover(rt, email))
  })

  const loginError = (c: Context<AppEnv>, code: SsoErrorCode) => {
    noStore(c)
    return c.redirect(`${config.appUrl}/login?sso_error=${code}`, 302)
  }

  r.get('/start', rateLimit({ name: 'ssoStart', limit: 30, windowMs: MINUTE }), async (c) => {
    noStore(c)
    // Reuse the browser-binding value across tabs so parallel attempts in one browser all stay valid.
    let browserToken = getCookie(c, BROWSER_COOKIE)
    if (!browserToken || !/^[A-Za-z0-9_-]{43}$/.test(browserToken)) browserToken = randomToken()
    try {
      const url = await sso.startLogin(rt, {
        connectionId: c.req.query('connection') || undefined,
        email: c.req.query('email')?.trim().toLowerCase() || undefined,
        returnTo: c.req.query('returnTo'),
        browserToken,
      })
      setCookie(c, BROWSER_COOKIE, browserToken, {
        httpOnly: true,
        sameSite: 'Lax', // sent on the IdP's top-level GET redirect back to /callback
        secure: config.secureCookies,
        path: BROWSER_COOKIE_PATH,
        maxAge: sso.LOGIN_ATTEMPT_TTL_MS / 1000,
      })
      c.header('Referrer-Policy', 'no-referrer')
      return c.redirect(url, 302)
    } catch (err) {
      if (err instanceof SsoError) {
        rt.deps.log.warn('sso start failed', { code: err.code, message: err.message })
        return loginError(c, err.code)
      }
      throw err
    }
  })

  r.get('/callback', rateLimit({ name: 'ssoCallback', limit: 30, windowMs: MINUTE }), async (c) => {
    noStore(c)
    c.header('Referrer-Policy', 'no-referrer')
    const params: Record<string, string> = {}
    for (const [k, v] of new URL(c.req.url).searchParams) if (!(k in params)) params[k] = v
    const meta = orgRequestMeta(c)
    try {
      const done = await sso.completeLogin(rt, { params, browserToken: getCookie(c, BROWSER_COOKIE), meta })
      const issued = await issueSession(rt.deps, done.userId, done.workspaceId, meta)
      setSessionCookie(c, issued.token)
      return c.redirect(`${config.appUrl}${done.returnTo}`, 302)
    } catch (err) {
      if (err instanceof SsoError) {
        rt.deps.log.warn('sso login failed', { code: err.code, message: err.message })
        return loginError(c, err.code)
      }
      // A browser navigation: never leave the user on a JSON error page.
      rt.deps.log.error('sso callback crashed', { err })
      return loginError(c, 'internal')
    }
  })

  return r
}
