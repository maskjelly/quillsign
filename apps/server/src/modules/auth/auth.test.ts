import type { AuthSession } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loginAs, signupAndLogin } from '../../testing/auth'
import { CookieJar, createTestApp, type TestApp } from '../../testing/index'
import { sessions, users } from './schema'
import { assertCanSendAsUser, purgeExpired } from './service'

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

async function errorCode(res: Response) {
  return ((await res.json()) as { error: { code: string } }).error.code
}

describe('auth: signup, login, sessions', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await createTestApp()
  })
  afterAll(async () => {
    await t.close()
  })

  it('signs up, sets an httpOnly session cookie and creates a personal workspace', async () => {
    const jar = new CookieJar()
    const res = jar.store(
      await t.request('/api/auth/signup', json({ name: 'Dana Okafor', email: '  Dana@Example.com ', password: 'correct horse battery' })),
    )
    expect(res.status).toBe(201)
    const cookie = res.headers.getSetCookie().find((l) => l.startsWith('qs_session='))!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Lax/i)
    expect(cookie).toMatch(/Path=\//)
    expect(cookie).toMatch(/Max-Age=2592000/)
    expect(cookie).not.toMatch(/Secure/i) // APP_URL is http in tests

    const body = (await res.json()) as AuthSession
    expect(body.user).toMatchObject({ email: 'dana@example.com', name: 'Dana Okafor', emailVerified: false, isInstanceAdmin: false })
    expect(body.workspaces).toEqual([{ id: body.activeWorkspaceId, name: "Dana's workspace", kind: 'personal', role: 'owner' }])
    expect(body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(JSON.stringify(body)).not.toMatch(/scrypt|passwordHash/)

    // The cookie token is never stored: the session row id is its sha256.
    const rows = await t.deps.db.select().from(sessions).where(eq(sessions.userId, body.user.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).not.toBe(jar.get('qs_session'))
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/)

    const [mail] = await t.outbox({ kind: 'verify_email', to: 'dana@example.com' })
    expect(mail?.subject).toBe('Confirm your email')
    expect(mail?.meta.links.verify).toMatch(/^http:\/\/localhost:5173\/verify-email\?token=[A-Za-z0-9_-]{43}$/)

    const me = await t.request('/api/auth/me', { headers: { cookie: jar.header() } })
    expect(me.status).toBe(200)
    expect(((await me.json()) as AuthSession).user.email).toBe('dana@example.com')
  })

  it('signup alone never grants instance admin (task #94: setup token required, see bootstrap.test.ts)', async () => {
    const second = await signupAndLogin(t)
    expect(second.user.isInstanceAdmin).toBe(false)
  })

  it('rejects a taken email (case-insensitive) with 409 email_taken', async () => {
    const res = await t.request('/api/auth/signup', json({ name: 'Other', email: 'DANA@example.com', password: 'another long password' }))
    expect(res.status).toBe(409)
    expect(await errorCode(res)).toBe('email_taken')
  })

  it('validates signup input with field-level issues', async () => {
    const short = await t.request('/api/auth/signup', json({ name: 'X', email: 'x@example.com', password: 'short' }))
    expect(short.status).toBe(422)
    const body = (await short.json()) as { error: { code: string; details: { path: string }[] } }
    expect(body.error.code).toBe('validation_failed')
    expect(body.error.details.map((d) => d.path)).toContain('password')

    const same = await t.request('/api/auth/signup', json({ name: 'X', email: 'same@example.com', password: 'Same@Example.com' }))
    expect(same.status).toBe(422)

    const badEmail = await t.request('/api/auth/signup', json({ name: 'X', email: 'not-an-email', password: 'long enough password' }))
    expect(badEmail.status).toBe(422)

    const notJson = await t.request('/api/auth/signup', { method: 'POST', body: 'name=x' })
    expect(notJson.status).toBe(415)
  })

  it('rejects cross-origin signup and login (login CSRF)', async () => {
    const res = await t.request('/api/auth/login', {
      ...json({ email: 'dana@example.com', password: 'correct horse battery' }),
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('csrf_failed')
  })

  it('logs in with the same error for a wrong password and an unknown email', async () => {
    const wrong = await t.request('/api/auth/login', json({ email: 'dana@example.com', password: 'wrong password here' }))
    const unknown = await t.request('/api/auth/login', json({ email: 'nobody@example.com', password: 'wrong password here' }))
    expect(wrong.status).toBe(401)
    expect(unknown.status).toBe(401)
    const a = (await wrong.json()) as { error: { message: string } }
    const b = (await unknown.json()) as { error: { message: string } }
    expect(a.error.message).toBe('Email or password is incorrect.')
    expect(b).toEqual(a)

    const ok = await loginAs(t, 'DANA@example.com', 'correct horse battery')
    expect(ok.user.email).toBe('dana@example.com')
  })

  it('GET /me is 401 without a session and ignores malformed cookies', async () => {
    expect((await t.request('/api/auth/me')).status).toBe(401)
    expect((await t.request('/api/auth/me', { headers: { cookie: 'qs_session=../../etc' } })).status).toBe(401)
    expect((await t.request('/api/auth/me', { headers: { cookie: `qs_session=${'a'.repeat(43)}` } })).status).toBe(401)
  })

  it('enforces CSRF token and Origin on cookie-authenticated mutations', async () => {
    const u = await signupAndLogin(t, { name: 'Alex Rivera' })
    const noToken = await t.request('/api/auth/me', {
      method: 'PATCH',
      headers: { cookie: u.jar.header(), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Mallory' }),
    })
    expect(noToken.status).toBe(403)
    expect(await errorCode(noToken)).toBe('csrf_failed')

    const wrongToken = await u.request('/api/auth/me', { method: 'PATCH', headers: { 'x-csrf-token': 'x'.repeat(43) }, json: { name: 'Mallory' } })
    expect(wrongToken.status).toBe(403)

    const badOrigin = await u.request('/api/auth/me', { method: 'PATCH', headers: { origin: 'https://evil.example' }, json: { name: 'Mallory' } })
    expect(badOrigin.status).toBe(403)

    // No Origin header: allowed only with Sec-Fetch-Site: same-origin.
    const noOrigin = await t.app.request('/api/auth/me', {
      method: 'PATCH',
      headers: { ...u.headers(), 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ name: 'Mallory' }),
    })
    expect(noOrigin.status).toBe(403)

    const ok = await u.request('/api/auth/me', { method: 'PATCH', json: { name: '  Alex R.  ' } })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as AuthSession).user.name).toBe('Alex R.')
  })

  it('logs out: deletes the session and clears the cookie', async () => {
    const u = await signupAndLogin(t)
    const res = await u.request('/api/auth/logout', { method: 'POST', json: {} })
    expect(res.status).toBe(204)
    expect(res.headers.getSetCookie().some((l) => /^qs_session=;/.test(l) && /Max-Age=0/i.test(l))).toBe(true)
    expect((await t.request('/api/auth/me', { headers: { cookie: `qs_session=${u.jar.get('qs_session') ?? 'gone'}` } })).status).toBe(401)
    // Logging out again without a session is harmless.
    expect((await t.request('/api/auth/logout', json({}))).status).toBe(204)
  })

  it('slides the session at most hourly and expires it after SESSION_TTL_DAYS of inactivity', async () => {
    const u = await signupAndLogin(t)
    const me = () => t.request('/api/auth/me', { headers: { cookie: u.jar.header() } })
    const first = await me()
    expect(first.status).toBe(200)
    expect(first.headers.getSetCookie()).toEqual([])

    t.clock.advance(2 * 60 * 60 * 1000)
    const slid = await me()
    expect(slid.status).toBe(200)
    expect(slid.headers.getSetCookie().some((l) => l.startsWith('qs_session='))).toBe(true)

    t.clock.advance(31 * 24 * 60 * 60 * 1000)
    expect((await me()).status).toBe(401)
  })

  it('changes the password and revokes other sessions only', async () => {
    const u = await signupAndLogin(t, { password: 'first password 123' })
    const other = await loginAs(t, u.user.email, 'first password 123')

    const wrong = await u.request('/api/auth/password', { method: 'POST', json: { currentPassword: 'nope nope nope', newPassword: 'second password 456' } })
    expect(wrong.status).toBe(422)

    const ok = await u.request('/api/auth/password', { method: 'POST', json: { currentPassword: 'first password 123', newPassword: 'second password 456' } })
    expect(ok.status).toBe(204)
    expect((await u.request('/api/auth/me')).status).toBe(200)
    expect((await other.request('/api/auth/me')).status).toBe(401)
    await expect(loginAs(t, u.user.email, 'first password 123')).rejects.toThrow(/401/)
    await loginAs(t, u.user.email, 'second password 456')
  })

  it('API keys can read /me but cannot change the account or switch workspaces', async () => {
    const u = await signupAndLogin(t)
    const created = await u.request('/api/api-keys', { method: 'POST', json: { name: 'CI' } })
    expect(created.status).toBe(201)
    const { secret } = (await created.json()) as { secret: string }
    const bearer = { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }
    const me = await t.app.request('/api/auth/me', { headers: bearer })
    expect(me.status).toBe(200)
    expect(((await me.json()) as AuthSession).user.id).toBe(u.user.id)
    for (const [method, path, body] of [
      ['PATCH', '/api/auth/me', { name: 'Robot' }],
      ['POST', '/api/auth/password', { currentPassword: u.password, newPassword: 'robot password 999' }],
      ['POST', `/api/workspaces/${u.workspaceId}/activate`, {}],
    ] as const) {
      const res = await t.app.request(path, { method, headers: bearer, body: JSON.stringify(body) })
      expect(res.status).toBe(403)
    }
  })

  it('purgeExpired removes expired sessions', async () => {
    const u = await signupAndLogin(t)
    t.clock.advance(40 * 24 * 60 * 60 * 1000)
    await purgeExpired(t.deps)
    const rows = await t.deps.db.select().from(sessions).where(eq(sessions.userId, u.user.id))
    expect(rows).toHaveLength(0)
  })
})

describe('auth: password reset', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await createTestApp()
  })
  afterAll(async () => {
    await t.close()
  })

  it('answers 202 for unknown emails without sending mail', async () => {
    const res = await t.request('/api/auth/password-reset/request', json({ email: 'ghost@example.com' }))
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({})
    expect(await t.outbox({ kind: 'password_reset' })).toHaveLength(0)
  })

  it('resets the password with the emailed link, revokes sessions, and signs in', async () => {
    const u = await signupAndLogin(t, { email: 'reset@example.com', password: 'old password 123' })
    const res = await t.request('/api/auth/password-reset/request', json({ email: 'RESET@example.com' }))
    expect(res.status).toBe(202)
    const [mail] = await t.outbox({ kind: 'password_reset', to: 'reset@example.com' })
    expect(mail?.subject).toBe('Reset your Quillsign password')
    const link = new URL(mail!.meta.links.reset!)
    expect(link.pathname).toBe('/reset')
    const token = link.searchParams.get('token')!

    const jar = new CookieJar()
    const confirm = jar.store(await t.request('/api/auth/password-reset/confirm', json({ token, password: 'new password 456' })))
    expect(confirm.status).toBe(200)
    const session = (await confirm.json()) as AuthSession
    expect(session.user.email).toBe('reset@example.com')
    // Receiving the reset mail proves the address.
    expect(session.user.emailVerified).toBe(true)
    expect(jar.get('qs_session')).toBeTruthy()

    expect((await u.request('/api/auth/me')).status).toBe(401)
    await expect(loginAs(t, 'reset@example.com', 'old password 123')).rejects.toThrow(/401/)
    await loginAs(t, 'reset@example.com', 'new password 456')

    const reuse = await t.request('/api/auth/password-reset/confirm', json({ token, password: 'third password 789' }))
    expect(reuse.status).toBe(404)
    expect(await errorCode(reuse)).toBe('token_invalid')
  })

  it('rejects expired and unknown reset tokens', async () => {
    await signupAndLogin(t, { email: 'late@example.com' })
    await t.request('/api/auth/password-reset/request', json({ email: 'late@example.com' }))
    const [mail] = await t.outbox({ kind: 'password_reset', to: 'late@example.com' })
    const token = new URL(mail!.meta.links.reset!).searchParams.get('token')!

    t.clock.advance(61 * 60 * 1000)
    const expired = await t.request('/api/auth/password-reset/confirm', json({ token, password: 'new password 456' }))
    expect(expired.status).toBe(410)
    expect(await errorCode(expired)).toBe('token_expired')

    const unknown = await t.request('/api/auth/password-reset/confirm', json({ token: 'x'.repeat(43), password: 'new password 456' }))
    expect(unknown.status).toBe(404)
    expect(await errorCode(unknown)).toBe('token_invalid')
  })
})

describe('auth: email verification', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await createTestApp()
  })
  afterAll(async () => {
    await t.close()
  })

  const tokenFrom = (link: string) => new URL(link).searchParams.get('token')!

  it('verifies with the emailed link; a second click is harmless', async () => {
    const u = await signupAndLogin(t, { email: 'verify@example.com' })
    const [mail] = await t.outbox({ kind: 'verify_email', to: 'verify@example.com' })
    const token = tokenFrom(mail!.meta.links.verify!)

    const res = await t.request('/api/auth/verify-email', json({ token }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ verified: true })
    expect((await t.request('/api/auth/verify-email', json({ token }))).status).toBe(200)

    const me = (await (await u.request('/api/auth/me')).json()) as AuthSession
    expect(me.user.emailVerified).toBe(true)

    // Already verified: resend is a no-op.
    expect((await u.request('/api/auth/verify-email/resend', { method: 'POST', json: {} })).status).toBe(202)
    expect(await t.outbox({ kind: 'verify_email', to: 'verify@example.com' })).toHaveLength(1)
  })

  it('rejects unknown and expired tokens; resend issues a fresh link', async () => {
    const u = await signupAndLogin(t, { email: 'slow@example.com' })
    const unknown = await t.request('/api/auth/verify-email', json({ token: 'y'.repeat(43) }))
    expect(unknown.status).toBe(404)

    t.clock.advance(8 * 24 * 60 * 60 * 1000)
    const [first] = await t.outbox({ kind: 'verify_email', to: 'slow@example.com' })
    const expired = await t.request('/api/auth/verify-email', json({ token: tokenFrom(first!.meta.links.verify!) }))
    expect(expired.status).toBe(410)

    // The session outlives the link (8 days < 30-day TTL): ask for a new one.
    expect((await u.request('/api/auth/me')).status).toBe(200)
    expect((await u.request('/api/auth/verify-email/resend', { method: 'POST', json: {} })).status).toBe(202)
    const mails = await t.outbox({ kind: 'verify_email', to: 'slow@example.com' })
    expect(mails).toHaveLength(2)
    const fresh = mails.map((m) => m.meta.links.verify!).find((l) => l !== first!.meta.links.verify)!
    expect((await t.request('/api/auth/verify-email', json({ token: tokenFrom(fresh) }))).status).toBe(200)
    const [row] = await t.deps.db.select().from(users).where(eq(users.email, 'slow@example.com'))
    expect(row?.emailVerifiedAt).toBeInstanceOf(Date)
  })
})

describe('auth: rate limits', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await createTestApp({ rateLimit: true })
  })
  afterAll(async () => {
    await t.close()
  })

  it('limits login attempts per IP + email with 429 and Retry-After', async () => {
    const attempt = () => t.request('/api/auth/login', json({ email: 'target@example.com', password: 'guess guess guess' }))
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401)
    const limited = await attempt()
    expect(limited.status).toBe(429)
    expect(await errorCode(limited)).toBe('rate_limited')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)

    // Another email from the same client is still allowed.
    expect((await t.request('/api/auth/login', json({ email: 'other@example.com', password: 'guess guess guess' }))).status).toBe(401)

    // The window resets.
    t.clock.advance(61 * 1000)
    expect((await attempt()).status).toBe(401)
  })

  it('limits password reset requests per IP + email', async () => {
    const req = () => t.request('/api/auth/password-reset/request', json({ email: 'victim@example.com' }))
    for (let i = 0; i < 5; i++) expect((await req()).status).toBe(202)
    expect((await req()).status).toBe(429)
  })
})

describe('auth: cloud mode sending requires a verified email', () => {
  it('assertCanSendAsUser blocks unverified users in cloud mode only', async () => {
    const cloud = await createTestApp({ mode: 'cloud' })
    const selfhost = await createTestApp()
    try {
      const c = await signupAndLogin(cloud)
      expect(c.user.isInstanceAdmin).toBe(false) // no instance admin in cloud mode
      await expect(assertCanSendAsUser(cloud.deps, c.user.id)).rejects.toMatchObject({ code: 'forbidden' })
      const [mail] = await cloud.outbox({ kind: 'verify_email', to: c.user.email })
      const token = new URL(mail!.meta.links.verify!).searchParams.get('token')!
      expect((await cloud.request('/api/auth/verify-email', json({ token }))).status).toBe(200)
      await expect(assertCanSendAsUser(cloud.deps, c.user.id)).resolves.toBeUndefined()

      const s = await signupAndLogin(selfhost)
      await expect(assertCanSendAsUser(selfhost.deps, s.user.id)).resolves.toBeUndefined()
    } finally {
      await cloud.close()
      await selfhost.close()
    }
  })
})
