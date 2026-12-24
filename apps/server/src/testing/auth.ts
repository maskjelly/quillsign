import type { AuthSession } from '@quillsign/core'
import { CookieJar, type TestApp } from './index'

// Test helper for any module that needs a signed-in user (board decision backend:auth-middleware).
//
//   const dana = await signupAndLogin(t, { email: 'dana@example.com' })
//   const res = await t.request('/api/envelopes', { method: 'POST', headers: dana.headers(), body: JSON.stringify({...}) })
//
// `headers()` sends the session cookie, X-CSRF-Token and Content-Type: application/json (Origin is added by t.request).

export interface SignedInUser {
  jar: CookieJar
  session: AuthSession
  user: AuthSession['user']
  csrf: string
  /** Active (personal) workspace id. */
  workspaceId: string
  password: string
  headers(extra?: Record<string, string>): Record<string, string>
  /** Like t.request, but with this user's cookie + CSRF headers; stores Set-Cookie updates. */
  request(path: string, init?: RequestInit & { json?: unknown }): Promise<Response>
}

let counter = 0

export async function signupAndLogin(
  t: TestApp,
  input: { email?: string; name?: string; password?: string } = {},
): Promise<SignedInUser> {
  counter++
  const email = input.email ?? `user${counter}-${Date.now().toString(36)}@example.com`
  const name = input.name ?? `Test User ${counter}`
  const password = input.password ?? 'correct horse battery staple'
  const jar = new CookieJar()
  const res = jar.store(
    await t.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, email, password }),
    }),
  )
  if (res.status !== 201) throw new Error(`signupAndLogin failed: ${res.status} ${await res.text()}`)
  const session = (await res.json()) as AuthSession
  return userFromSession(t, jar, session, password)
}

/** Sign in an existing account. */
export async function loginAs(t: TestApp, email: string, password: string): Promise<SignedInUser> {
  const jar = new CookieJar()
  const res = jar.store(
    await t.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
  )
  if (res.status !== 200) throw new Error(`loginAs failed: ${res.status} ${await res.text()}`)
  return userFromSession(t, jar, (await res.json()) as AuthSession, password)
}

function userFromSession(t: TestApp, jar: CookieJar, session: AuthSession, password: string): SignedInUser {
  const u: SignedInUser = {
    jar,
    session,
    user: session.user,
    csrf: session.csrfToken,
    workspaceId: session.activeWorkspaceId,
    password,
    headers: (extra = {}) => ({
      cookie: jar.header(),
      'x-csrf-token': u.csrf,
      'content-type': 'application/json',
      ...extra,
    }),
    request: async (path, init = {}) => {
      const { json, headers, ...rest } = init
      const merged = { ...u.headers(), ...Object.fromEntries(new Headers(headers).entries()) }
      const res = await t.request(path, { ...rest, headers: merged, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) })
      return jar.store(res)
    },
  }
  return u
}
