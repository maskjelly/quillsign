import type { AuthSession } from '@quillsign/core'
import type { Context } from 'hono'
import type { AppEnv } from '../../platform/context'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from '../apikeys/middleware'
import { clearSessionCookie, setSessionCookie } from './cookies'
import { authLimit, ipOf } from './limits'
import { assertSameOrigin, requireAuth } from './middleware'
import * as auth from './service'
import {
  changePasswordSchema, emptySchema, loginSchema, passwordResetConfirmSchema, passwordResetRequestSchema, signupSchema,
  updateMeSchema, verifyEmailSchema,
} from './validation'

// /api/auth (docs/ARCHITECTURE.md §10.2). Public POSTs still require a same-origin request (login CSRF).
// Account changes (profile, password, verification resend) are session-only: API keys get 403 forbidden.

const clientMeta = (c: Context<AppEnv>): auth.ClientMeta => ({ ip: c.get('clientIp'), userAgent: c.req.header('user-agent') ?? null })

export function authRoutes() {
  const r = createRouter()

  r.post('/signup', async (c) => {
    assertSameOrigin(c)
    authLimit(c, 'signup', ipOf(c))
    const body = await parseJson(c, signupSchema)
    const issued = await auth.signup(c.get('deps'), body, clientMeta(c))
    setSessionCookie(c, issued.token)
    return c.json<AuthSession>(issued.authSession, 201)
  })

  r.post('/login', async (c) => {
    assertSameOrigin(c)
    const body = await parseJson(c, loginSchema)
    authLimit(c, 'loginIp', ipOf(c))
    authLimit(c, 'login', `${ipOf(c)}|${body.email}`)
    const issued = await auth.login(c.get('deps'), body, clientMeta(c))
    setSessionCookie(c, issued.token)
    return c.json<AuthSession>(issued.authSession)
  })

  r.post('/logout', async (c) => {
    // Idempotent: signing out without a session just clears the cookie.
    if (c.get('auth')) {
      const a = requireAuth(c)
      if (a.sessionId) await auth.deleteSession(c.get('deps'), a.sessionId)
    } else {
      assertSameOrigin(c)
    }
    clearSessionCookie(c)
    return c.body(null, 204)
  })

  r.get('/me', async (c) => {
    const a = requireAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<AuthSession>(await auth.authSessionFor(c.get('deps'), a.userId, a.workspaceId, a.csrfToken ?? ''))
  })

  r.patch('/me', async (c) => {
    const a = requireSessionAuth(c)
    const body = await parseJson(c, updateMeSchema)
    await auth.updateProfile(c.get('deps'), a.userId, body)
    return c.json<AuthSession>(await auth.authSessionFor(c.get('deps'), a.userId, a.workspaceId, a.csrfToken ?? ''))
  })

  r.post('/password', async (c) => {
    const a = requireSessionAuth(c)
    const body = await parseJson(c, changePasswordSchema)
    authLimit(c, 'changePassword', a.userId)
    await auth.changePassword(c.get('deps'), { userId: a.userId, ...body, keepSessionId: a.sessionId })
    return c.body(null, 204)
  })

  r.post('/password-reset/request', async (c) => {
    assertSameOrigin(c)
    const { email } = await parseJson(c, passwordResetRequestSchema)
    authLimit(c, 'resetRequest', `${ipOf(c)}|${email}`)
    await auth.requestPasswordReset(c.get('deps'), email)
    return c.json({}, 202)
  })

  r.post('/password-reset/confirm', async (c) => {
    assertSameOrigin(c)
    authLimit(c, 'tokenRedeem', ipOf(c))
    const body = await parseJson(c, passwordResetConfirmSchema)
    const issued = await auth.confirmPasswordReset(c.get('deps'), body, clientMeta(c))
    setSessionCookie(c, issued.token)
    return c.json<AuthSession>(issued.authSession)
  })

  r.post('/verify-email', async (c) => {
    assertSameOrigin(c)
    authLimit(c, 'tokenRedeem', ipOf(c))
    const { token } = await parseJson(c, verifyEmailSchema)
    await auth.verifyEmail(c.get('deps'), token)
    return c.json({ verified: true as const })
  })

  r.post('/verify-email/resend', async (c) => {
    const a = requireSessionAuth(c)
    await parseJson(c, emptySchema)
    authLimit(c, 'resendVerify', a.userId)
    await auth.resendVerification(c.get('deps'), a.userId)
    return c.json({}, 202)
  })

  return r
}
