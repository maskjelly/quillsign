import { expect, test } from '@playwright/test'
import type { AuthSession } from '@quillsign/core'
import { expectError, expectJson, http, Jar, login, PASSWORD, signup, uniq, waitMail } from './lib'

test.describe('auth', () => {
  test('signup sets a session cookie, me works, duplicate email is 409', async () => {
    const email = uniq('ada')
    const jar = new Jar()
    const res = await http('/api/auth/signup', { json: { name: 'Ada QA', email, password: PASSWORD }, jar })
    const sc = res.headers.getSetCookie().join('\n')
    const s = await expectJson<AuthSession>(res, 201)
    expect(sc).toMatch(/qs_session=/)
    expect(sc.toLowerCase()).toContain('httponly')
    expect(sc.toLowerCase()).toContain('samesite=lax')
    expect(s.user.email).toBe(email)
    expect(s.csrfToken).toBeTruthy()
    expect(s.workspaces.find((w) => w.id === s.activeWorkspaceId)?.kind).toBe('personal')
    expect(JSON.stringify(s)).not.toContain('scrypt$')

    const me = await expectJson<AuthSession>(await http('/api/auth/me', { jar }), 200)
    expect(me.user.id).toBe(s.user.id)

    await expectError(await http('/api/auth/signup', { json: { name: 'Ada 2', email, password: PASSWORD } }), 409, 'email_taken')
  })

  test('signup validation: short password and bad email are 422', async () => {
    await expectError(await http('/api/auth/signup', { json: { name: 'X', email: uniq('x'), password: 'short' } }), 422, 'validation_failed')
    await expectError(await http('/api/auth/signup', { json: { name: 'X', email: 'not-an-email', password: PASSWORD } }), 422, 'validation_failed')
  })

  test('verify-email link from the outbox marks the user verified', async () => {
    const u = await signup('Vera QA', undefined, { verify: false })
    expect(u.session.user.emailVerified).toBe(false)
    const m = await waitMail({ kind: 'verify_email', to: u.email })
    const token = new URL(m.meta.links.verify!).searchParams.get('token')
    expect(await expectJson(await http('/api/auth/verify-email', { json: { token } }), 200)).toEqual({ verified: true })
    const me = await expectJson<AuthSession>(await u.req('/api/auth/me'), 200)
    expect(me.user.emailVerified).toBe(true)
  })

  test('login: wrong password and unknown email give the same 401', async () => {
    const u = await signup('Lin QA', undefined, { verify: false })
    const a = await expectError(await http('/api/auth/login', { json: { email: u.email, password: 'wrong password 123' } }), 401, 'unauthenticated')
    const b = await expectError(await http('/api/auth/login', { json: { email: uniq('nobody'), password: 'wrong password 123' } }), 401, 'unauthenticated')
    expect(a.message).toBe(b.message)
    const s = await login(u.email)
    expect(s.session.user.id).toBe(u.session.user.id)
  })

  test('CSRF: cookie mutation without X-CSRF-Token or with foreign Origin is 403', async () => {
    const u = await signup('Csrf QA', undefined, { verify: false })
    await expectError(await http('/api/envelopes', { json: { title: 'x' }, jar: u.jar }), 403, 'csrf_failed')
    await expectError(
      await http('/api/envelopes', { json: { title: 'x' }, jar: u.jar, origin: false, headers: { origin: 'https://evil.example', 'x-csrf-token': u.csrf } }),
      403,
      'csrf_failed',
    )
  })

  test('logout clears the session; the old cookie no longer authenticates', async () => {
    const u = await signup('Lou QA', undefined, { verify: false })
    const oldCookie = u.jar.header()
    const res = await u.req('/api/auth/logout', { json: {} })
    expect(res.status).toBe(204)
    expect(res.headers.getSetCookie().join('\n')).toMatch(/qs_session=;|qs_session=.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/i)
    await expectError(await http('/api/auth/me', { headers: { cookie: oldCookie } }), 401, 'unauthenticated')
  })

  test('password reset via outbox: request is 202 for any email, confirm logs in and revokes old sessions', async () => {
    const u = await signup('Rita QA', undefined, { verify: false })
    const second = await login(u.email)
    expect(await expectJson(await http('/api/auth/password-reset/request', { json: { email: uniq('ghost') } }), 202)).toEqual({})
    expect(await expectJson(await http('/api/auth/password-reset/request', { json: { email: u.email } }), 202)).toEqual({})
    const mail = await waitMail({ kind: 'password_reset', to: u.email })
    const link = new URL(mail.meta.links.reset!)
    expect(link.pathname).toBe('/reset')
    const token = link.searchParams.get('token')!
    expect(token.length).toBeGreaterThanOrEqual(32)

    const newPassword = 'a brand new passphrase 42'
    const jar = new Jar()
    const s = await expectJson<AuthSession>(await http('/api/auth/password-reset/confirm', { json: { token, password: newPassword }, jar }), 200)
    expect(s.user.id).toBe(u.session.user.id)
    expect(jar.has('qs_session')).toBe(true)

    // Other sessions revoked; old password rejected; new password works; token single-use.
    await expectError(await second.req('/api/auth/me'), 401, 'unauthenticated')
    await expectError(await u.req('/api/auth/me'), 401, 'unauthenticated')
    await expectError(await http('/api/auth/login', { json: { email: u.email, password: PASSWORD } }), 401, 'unauthenticated')
    await login(u.email, newPassword)
    await expectError(await http('/api/auth/password-reset/confirm', { json: { token, password: 'yet another passphrase' } }), 404, 'token_invalid')
  })

  test('unauthenticated access to user endpoints is 401', async () => {
    for (const p of ['/api/auth/me', '/api/envelopes', '/api/entitlements', '/api/api-keys', '/api/workspaces']) {
      await expectError(await http(p), 401, 'unauthenticated')
    }
  })
})
