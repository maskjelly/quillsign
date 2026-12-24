import { newId } from '@quillsign/core'
import { apiKeys, memberships, setSubscription, users, workspaces, type OrgEvent } from '@quillsign/server/plugin-api'
import { CookieJar, createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { isSsoJitHeld, prepareTeamRemovalBackfill } from '../teams/backfill'
import { normalizeDomain } from './domains'
import { idpEgressGuarded } from './index'
import { ssoConnections, ssoIdentities } from './schema'
import { loadSecretBox } from './secrets'
import { safeReturnTo } from './service'
import { createMockIdp, type MockIdp, type MockUser } from './testing/mock-idp'
import type { SsoConnectionResponse, SsoDiscoverResponse } from './types'

const CLIENT_ID = 'quillsign-test-client'
const CLIENT_SECRET = 'top-secret-client-secret-value'
const APP = 'http://localhost:5173'
const json = { 'content-type': 'application/json' }

let t: TestApp
let idp: MockIdp
let txt: Map<string, string[][]>
let events: OrgEvent[]
afterEach(() => t?.close())

/** A cloud instance with the ee plugin, an enterprise team workspace and its owner (owner@acme.test). */
async function setup(opts: { plan?: 'enterprise' | 'free'; env?: Record<string, string> } = {}) {
  txt = new Map()
  events = []
  t = await createTestApp(
    { mode: 'cloud' },
    {
      plugins: [
        createEePlugin({
          env: opts.env ?? {},
          // Cloud always guards IdP egress (#228): DNS answers a public address, then the in-process IdP stands in for the socket.
          sso: { resolver: async () => [{ address: '93.184.216.34', family: 4 }], connect: (url, init) => idp.fetch(url, init), resolveTxt: async (h) => txt.get(h) ?? Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })) },
        }),
      ],
    },
  )
  idp = await createMockIdp({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, clock: t.clock })
  const inner = t.deps.hooks.orgAudit
  t.deps.hooks.orgAudit = { record: async (e) => void (events.push(e), await inner.record(e)) }
  const ws = await teamWorkspace('Acme')
  await setSubscription(t.deps, ws, { plan: opts.plan ?? 'enterprise', provider: 'manual' })
  const owner = await seedUser(t.deps, { workspaceId: ws, role: 'owner', email: 'owner@acme.test', name: 'Olive Owner' })
  return { ws, owner }
}

async function teamWorkspace(name: string): Promise<string> {
  const creator = await seedUser(t.deps)
  const id = newId('ws')
  const now = t.clock()
  await t.deps.db.insert(workspaces).values({ id, name, kind: 'team', createdBy: creator.userId, createdAt: now, updatedAt: now })
  return id
}

const putConnection = (u: SeededUser, body: Record<string, unknown>) =>
  t.request('/api/ee/sso/connection', { method: 'PUT', headers: u.headers(json), body: JSON.stringify(body) })

const baseConnection = { issuer: 'https://idp.acme.test', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, displayName: 'Acme SSO' }

async function configured(u: SeededUser, extra: Record<string, unknown> = {}, domain = 'acme.test') {
  const res = await putConnection(u, { ...baseConnection, ...extra })
  expect(res.status).toBe(200)
  const added = (await (
    await t.request('/api/ee/sso/connection/domains', { method: 'POST', headers: u.headers(json), body: JSON.stringify({ domain }) })
  ).json()) as SsoConnectionResponse
  const record = added.connection!.domains.find((d) => d.domain === domain)!.txtRecord
  txt.set(record.name, [[record.value.slice(0, 10), record.value.slice(10)]]) // TXT strings arrive chunked
  const verified = await t.request(`/api/ee/sso/connection/domains/${domain}/verify`, { method: 'POST', headers: u.headers(json), body: '{}' })
  expect(verified.status).toBe(200)
  return (await verified.json()) as SsoConnectionResponse
}

/** Browser login: start (by email) -> IdP -> callback. Returns the callback response and the browser's cookies. */
async function ssoLogin(user: MockUser, opts: { returnTo?: string; jar?: CookieJar; skipCookie?: boolean; mutate?: (q: Record<string, string>) => void } = {}) {
  const jar = opts.jar ?? new CookieJar()
  const qs = new URLSearchParams({ email: user.email ?? 'nobody@acme.test', ...(opts.returnTo ? { returnTo: opts.returnTo } : {}) })
  const start = jar.store(await t.request(`/api/ee/sso/start?${qs}`, { headers: { cookie: jar.header() } }))
  expect(start.status).toBe(302)
  const location = start.headers.get('location')!
  const query = idp.authorize(location, user)
  opts.mutate?.(query)
  const callback = jar.store(
    await t.request(`/api/ee/sso/callback?${new URLSearchParams(query)}`, { headers: opts.skipCookie ? {} : { cookie: jar.header() } }),
  )
  return { start, location, query, callback, jar }
}

const errorOf = (res: Response) => new URL(res.headers.get('location')!).searchParams.get('sso_error')

async function me(jar: CookieJar) {
  const res = await t.request('/api/auth/me', { headers: { cookie: jar.header() } })
  return { status: res.status, body: (await res.json()) as { user: { id: string; email: string; name: string; emailVerified: boolean }; activeWorkspaceId: string; workspaces: { id: string; role: string; kind: string }[] } }
}

describe('SSO connection admin API', () => {
  it('is gated by the sso entitlement and owner/admin role; GET works without the entitlement', async () => {
    const { ws, owner } = await setup({ plan: 'free' })
    const get = await t.request('/api/ee/sso/connection', { headers: owner.headers() })
    expect(get.status).toBe(200)
    expect(await get.json()).toEqual({ connection: null, redirectUri: `${APP}/api/ee/sso/callback`, secretKeyConfigured: true })
    const locked = await putConnection(owner, baseConnection)
    expect(locked.status).toBe(402)
    expect(await locked.json()).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'sso' } } })

    await setSubscription(t.deps, ws, { plan: 'enterprise', provider: 'manual' })
    const member = await seedUser(t.deps, { workspaceId: ws, role: 'member' })
    expect((await putConnection(member, baseConnection)).status).toBe(403)
    expect((await t.request('/api/ee/sso/connection', { headers: member.headers() })).status).toBe(403)
  })

  it('runs discovery, seals the client secret and never returns it', async () => {
    const { ws, owner } = await setup()
    const res = await putConnection(owner, baseConnection)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain(CLIENT_SECRET)
    const body = JSON.parse(text) as SsoConnectionResponse
    expect(body.connection).toMatchObject({
      protocol: 'oidc',
      displayName: 'Acme SSO',
      issuer: 'https://idp.acme.test',
      clientId: CLIENT_ID,
      scopes: ['openid', 'email', 'profile'],
      hasClientSecret: true,
      enabled: true,
      enforce: false,
      jitProvisioning: true,
      defaultRole: 'member',
      domains: [],
    })
    const [row] = await t.deps.db.select().from(ssoConnections).where(eq(ssoConnections.workspaceId, ws))
    expect(row!.secretSealed).toMatch(/^v1\.[0-9a-f]{8}\./)
    expect(row!.secretSealed).not.toContain(CLIENT_SECRET)
    expect(row!.config).toMatchObject({ tokenEndpoint: 'https://idp.acme.test/token', jwksUri: 'https://idp.acme.test/jwks', tokenAuthMethod: 'client_secret_basic' })

    // Update without a secret keeps the stored one.
    const upd = await putConnection(owner, { issuer: baseConnection.issuer, clientId: CLIENT_ID, defaultRole: 'viewer' })
    expect(upd.status).toBe(200)
    const [after] = await t.deps.db.select().from(ssoConnections).where(eq(ssoConnections.workspaceId, ws))
    expect(after!.secretSealed).toBe(row!.secretSealed)
    expect(after!.defaultRole).toBe('viewer')
    expect(events.filter((e) => e.type === 'sso.config_updated').map((e) => e.data?.action)).toEqual(['created', 'updated'])
  })

  it('rejects a mismatched discovery issuer, plain http issuers and personal workspaces', async () => {
    const { owner } = await setup()
    idp.discoveryPatch = { issuer: 'https://evil.test' }
    const bad = await putConnection(owner, baseConnection)
    expect(bad.status).toBe(422)
    expect(await bad.json()).toMatchObject({ error: { code: 'validation_failed', details: [{ path: 'issuer' }] } })
    idp.discoveryPatch = {}
    expect((await putConnection(owner, { ...baseConnection, issuer: 'http://idp.acme.test' })).status).toBe(422)
    expect((await putConnection(owner, { ...baseConnection, clientSecret: undefined })).status).toBe(422) // first save needs a secret

    const solo = await seedUser(t.deps) // personal workspace
    await setSubscription(t.deps, solo.workspaceId, { plan: 'enterprise', provider: 'manual' })
    const personal = await putConnection(solo, baseConnection)
    expect(personal.status).toBe(409)
    expect(await personal.json()).toMatchObject({ error: { code: 'invalid_state' } })
  })
})

describe('SSO domains', () => {
  it('verifies a domain by DNS TXT and allows one verified owner per domain', async () => {
    const { owner } = await setup()
    await putConnection(owner, baseConnection)
    const add = await t.request('/api/ee/sso/connection/domains', { method: 'POST', headers: owner.headers(json), body: JSON.stringify({ domain: 'Acme.TEST.' }) })
    expect(add.status).toBe(201)
    const d = ((await add.json()) as SsoConnectionResponse).connection!.domains[0]!
    expect(d).toMatchObject({ domain: 'acme.test', verified: false, txtRecord: { name: '_quillsign-verification.acme.test' } })
    expect(d.txtRecord.value).toMatch(/^quillsign-verification=[A-Za-z0-9_-]{43}$/)

    const verify = () => t.request('/api/ee/sso/connection/domains/acme.test/verify', { method: 'POST', headers: owner.headers(json), body: '{}' })
    const missing = await verify()
    expect(missing.status).toBe(409)
    txt.set(d.txtRecord.name, [['quillsign-verification=wrong']])
    expect((await verify()).status).toBe(409)
    txt.set(d.txtRecord.name, [['v=spf1 -all'], [d.txtRecord.value]])
    const ok = await verify()
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as SsoConnectionResponse).connection!.domains[0]).toMatchObject({ verified: true })
    expect(events.some((e) => e.type === 'sso.domain_verified' && e.data?.domain === 'acme.test')).toBe(true)

    // Another workspace may list the domain but can never verify it while Acme holds it.
    const other = await teamWorkspace('Other')
    await setSubscription(t.deps, other, { plan: 'enterprise', provider: 'manual' })
    const rival = await seedUser(t.deps, { workspaceId: other, role: 'owner' })
    await putConnection(rival, baseConnection)
    const add2 = await t.request('/api/ee/sso/connection/domains', { method: 'POST', headers: rival.headers(json), body: JSON.stringify({ domain: 'acme.test' }) })
    expect(add2.status).toBe(201)
    const rec2 = ((await add2.json()) as SsoConnectionResponse).connection!.domains[0]!.txtRecord
    txt.set(rec2.name, [[rec2.value]])
    const conflict = await t.request('/api/ee/sso/connection/domains/acme.test/verify', { method: 'POST', headers: rival.headers(json), body: '{}' })
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toMatchObject({ error: { code: 'conflict' } })

    // Instance-admin vouching is self-host only.
    const vouch = await t.request('/api/ee/sso/connection/domains/acme.test/verify', {
      method: 'POST',
      headers: rival.headers(json),
      body: JSON.stringify({ method: 'instance_admin' }),
    })
    expect(vouch.status).toBe(403)
    expect((await t.request('/api/ee/sso/connection/domains', { method: 'POST', headers: rival.headers(json), body: JSON.stringify({ domain: 'not a domain' }) })).status).toBe(422)
  })
})

describe('SSO login (OIDC)', () => {
  it('uses state + nonce + PKCE S256 and provisions a new user just in time with the default role', async () => {
    const { ws, owner } = await setup()
    await configured(owner)
    const { location, callback, jar, start } = await ssoLogin(
      { sub: 'idp-user-1', email: 'Dana@Acme.test', email_verified: true, name: 'Dana Scully' },
      { returnTo: '/envelopes/new' },
    )
    const auth = new URL(location).searchParams
    expect(auth.get('redirect_uri')).toBe(`${APP}/api/ee/sso/callback`)
    expect(auth.get('code_challenge_method')).toBe('S256')
    expect(auth.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(auth.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(auth.get('scope')).toBe('openid email profile')
    const browserCookie = start.headers.getSetCookie().find((c) => c.startsWith('qs_sso='))!
    expect(browserCookie).toMatch(/HttpOnly/i)
    expect(browserCookie).toMatch(/Path=\/api\/ee\/sso/)
    expect(browserCookie).toMatch(/SameSite=Lax/i)

    expect(callback.status).toBe(302)
    expect(callback.headers.get('location')).toBe(`${APP}/envelopes/new`)
    expect(jar.get('qs_session')).toBeTruthy()
    // Token request authenticated with client_secret_basic and the PKCE verifier.
    const tokenReq = idp.requests.find((r) => r.path === '/token')!
    expect(tokenReq.headers.get('authorization')).toMatch(/^Basic /)
    expect(new URLSearchParams(tokenReq.body).get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const session = await me(jar)
    expect(session.status).toBe(200)
    expect(session.body.user).toMatchObject({ email: 'dana@acme.test', name: 'Dana Scully', emailVerified: true })
    expect(session.body.activeWorkspaceId).toBe(ws)
    expect(session.body.workspaces.find((w) => w.id === ws)?.role).toBe('member')
    expect(session.body.workspaces.some((w) => w.kind === 'personal')).toBe(true)
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['sso.user_provisioned', 'auth.sso_login']))

    // Second login: same account via the identity link, nothing provisioned.
    events.length = 0
    const again = await ssoLogin({ sub: 'idp-user-1', email: 'dana@acme.test', email_verified: true, name: 'Dana Scully' })
    expect(again.callback.status).toBe(302)
    expect(again.callback.headers.get('location')).toBe(`${APP}/dashboard`)
    expect((await me(again.jar)).body.user.id).toBe(session.body.user.id)
    expect(events.map((e) => e.type)).toEqual(['auth.sso_login'])
    expect(await t.deps.db.select().from(users).where(eq(users.email, 'dana@acme.test'))).toHaveLength(1)
  })

  it('links an existing account by verified email and adds the membership; JIT off refuses strangers', async () => {
    const { ws, owner } = await setup()
    await configured(owner, { defaultRole: 'viewer' })
    const signup = await t.request('/api/auth/signup', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ name: 'Fox Mulder', email: 'fox@acme.test', password: 'trust-no-one-1013' }),
    })
    expect(signup.status).toBe(201)
    const fox = (await signup.json()) as { user: { id: string } }
    const { callback, jar } = await ssoLogin({ sub: 'fox-sub', email: 'fox@acme.test', name: 'F. Mulder' })
    expect(callback.status).toBe(302)
    const s = await me(jar)
    expect(s.body.user.id).toBe(fox.user.id)
    expect(s.body.workspaces.find((w) => w.id === ws)?.role).toBe('viewer')

    await putConnection(owner, { issuer: baseConnection.issuer, clientId: CLIENT_ID, jitProvisioning: false })
    const stranger = await ssoLogin({ sub: 'new-sub', email: 'walter@acme.test' })
    expect(errorOf(stranger.callback)).toBe('not_provisioned')
    expect(await t.deps.db.select().from(users).where(eq(users.email, 'walter@acme.test'))).toHaveLength(0)
    // Existing members still get in with JIT off.
    expect((await ssoLogin({ sub: 'fox-sub', email: 'fox@acme.test' })).callback.headers.get('location')).toBe(`${APP}/dashboard`)
    const failed = events.find((e) => e.type === 'auth.sso_login_failed')!
    expect(failed).toMatchObject({ workspaceId: ws, outcome: 'failure', data: { reason: 'not_provisioned' } })
  })

  it('JIT respects the workspace seat limit', async () => {
    const { ws, owner } = await setup()
    await configured(owner)
    await setSubscription(t.deps, ws, { plan: 'enterprise', provider: 'manual', seats: 2 }) // owner + one more
    expect((await ssoLogin({ sub: 'a', email: 'first@acme.test' })).callback.headers.get('location')).toBe(`${APP}/dashboard`)
    expect(errorOf((await ssoLogin({ sub: 'b', email: 'second@acme.test' })).callback)).toBe('seat_limit')
    // Existing members are unaffected.
    expect((await ssoLogin({ sub: 'a', email: 'first@acme.test' })).callback.headers.get('location')).toBe(`${APP}/dashboard`)
  })

  it('rejects replayed, cross-browser and expired attempts', async () => {
    const { owner } = await setup()
    await configured(owner)
    const user = { sub: 's1', email: 'amy@acme.test' }
    const first = await ssoLogin(user)
    expect(first.callback.status).toBe(302)
    const replay = await t.request(`/api/ee/sso/callback?${new URLSearchParams(first.query)}`, { headers: { cookie: first.jar.header() } })
    expect(errorOf(replay)).toBe('state_invalid')

    expect(errorOf((await ssoLogin(user, { skipCookie: true })).callback)).toBe('state_invalid')

    const jar = new CookieJar()
    const start = jar.store(await t.request(`/api/ee/sso/start?email=amy@acme.test`))
    const q = idp.authorize(start.headers.get('location')!, user)
    t.clock.advance(11 * 60 * 1000)
    const late = await t.request(`/api/ee/sso/callback?${new URLSearchParams(q)}`, { headers: { cookie: jar.header() } })
    expect(errorOf(late)).toBe('state_expired')
    expect(late.headers.get('location')).toBe(`${APP}/login?sso_error=state_expired`)
  })

  it('rejects bad ID tokens: nonce, audience, unknown signing key, wrong issuer in the response', async () => {
    const { owner } = await setup()
    await configured(owner)
    const user = { sub: 's2', email: 'kim@acme.test' }
    idp.tamper = { claims: { nonce: 'not-the-nonce' } }
    expect(errorOf((await ssoLogin(user)).callback)).toBe('token_invalid')
    idp.tamper = { claims: { aud: 'someone-else' } }
    expect(errorOf((await ssoLogin(user)).callback)).toBe('token_invalid')
    idp.tamper = { foreignKey: true }
    expect(errorOf((await ssoLogin(user)).callback)).toBe('token_invalid')
    idp.tamper = {}
    expect(errorOf((await ssoLogin(user, { mutate: (q) => void (q.iss = 'https://evil.test') })).callback)).toBe('token_invalid')
    expect(errorOf((await ssoLogin(user, { mutate: (q) => void (delete q.code, (q.error = 'access_denied')) })).callback)).toBe('idp_error')
    expect(await t.deps.db.select().from(users).where(eq(users.email, 'kim@acme.test'))).toHaveLength(0)
  })

  it('only accepts verified emails on verified domains; falls back to userinfo for the email', async () => {
    const { owner } = await setup()
    await configured(owner)
    // Domain added but not verified: does nothing.
    await t.request('/api/ee/sso/connection/domains', { method: 'POST', headers: owner.headers(json), body: JSON.stringify({ domain: 'unverified.test' }) })
    expect(errorOf((await ssoLogin({ sub: 'x', email: 'eve@acme.test' }, { mutate: () => {} })).callback)).toBeNull()

    const jar = new CookieJar()
    const start = jar.store(await t.request(`/api/ee/sso/start?email=eve@unverified.test`))
    expect(errorOf(start)).toBe('sso_unavailable')
    const viaConn = jar.store(await t.request(`/api/ee/sso/start?email=eve@acme.test`))
    const q = idp.authorize(viaConn.headers.get('location')!, { sub: 'y', email: 'eve@unverified.test' })
    expect(errorOf(await t.request(`/api/ee/sso/callback?${new URLSearchParams(q)}`, { headers: { cookie: jar.header() } }))).toBe('domain_not_allowed')

    expect(errorOf((await ssoLogin({ sub: 'z', email: 'zed@acme.test', email_verified: false })).callback)).toBe('email_unverified')

    idp.tamper = { emailOnlyInUserinfo: true }
    const viaUserinfo = await ssoLogin({ sub: 'u', email: 'una@acme.test', name: 'Una' })
    expect(viaUserinfo.callback.headers.get('location')).toBe(`${APP}/dashboard`)
    expect(idp.requests.some((r) => r.path === '/userinfo')).toBe(true)
    expect(errorOf((await ssoLogin({ sub: 'n', email: 'nil@acme.test' }, { returnTo: '//evil.test/x' })).callback)).toBeNull()
  })

  it('stops working when the connection is disabled or the entitlement lapses', async () => {
    const { ws, owner } = await setup()
    await configured(owner)
    await putConnection(owner, { issuer: baseConnection.issuer, clientId: CLIENT_ID, enabled: false })
    expect(errorOf((await t.request('/api/ee/sso/start?email=a@acme.test')))).toBe('sso_unavailable')
    await putConnection(owner, { issuer: baseConnection.issuer, clientId: CLIENT_ID, enabled: true })
    await setSubscription(t.deps, ws, { plan: 'team', provider: 'manual' })
    expect(errorOf((await t.request('/api/ee/sso/start?email=a@acme.test')))).toBe('sso_unavailable')
  })
})

describe('enforce SSO', () => {
  const login = (email: string, password: string) =>
    t.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ email, password }) })

  it('blocks password signup, login and reset for the verified domain; owners and other domains keep passwords', async () => {
    const { ws, owner } = await setup()
    const signup = await t.request('/api/auth/signup', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ name: 'Bob', email: 'bob@acme.test', password: 'correct-horse-battery' }),
    })
    expect(signup.status).toBe(201)
    await t.request('/api/auth/signup', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Out', email: 'out@else.test', password: 'correct-horse-battery' }) })
    const conn = (await configured(owner, { enforce: true })).connection!
    // bob verified his address earlier (an unverified account would be taken over by SSO with its password revoked, #204)
    await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.email, 'bob@acme.test'))
    // bob is a member of the workspace (not required for enforcement, but typical)
    await t.deps.db.insert(memberships).values({ id: newId('mem'), workspaceId: ws, userId: (await t.deps.db.select().from(users).where(eq(users.email, 'bob@acme.test')))[0]!.id, role: 'member', createdAt: t.clock() })

    const blocked = await login('bob@acme.test', 'correct-horse-battery')
    expect(blocked.status).toBe(403)
    expect(await blocked.json()).toMatchObject({ error: { code: 'forbidden', details: { reason: 'sso_required', ssoStartPath: `/api/ee/sso/start?connection=${conn.id}` } } })
    const newSignup = await t.request('/api/auth/signup', { method: 'POST', headers: json, body: JSON.stringify({ name: 'C', email: 'carol@acme.test', password: 'correct-horse-battery' }) })
    expect(newSignup.status).toBe(403)
    const reset = await t.request('/api/auth/password-reset/request', { method: 'POST', headers: json, body: JSON.stringify({ email: 'bob@acme.test' }) })
    expect(reset.status).toBe(403)
    expect(events.some((e) => e.type === 'auth.password_login_blocked' && e.workspaceId === ws)).toBe(true)

    expect((await login('out@else.test', 'correct-horse-battery')).status).toBe(200)
    // The owner is exempt (break-glass): a wrong password gets the normal 401, not sso_required.
    expect((await login(owner.email, 'wrong-password-123')).status).toBe(401)

    const discover = await t.request('/api/ee/sso/discover', { method: 'POST', headers: json, body: JSON.stringify({ email: 'bob@acme.test' }) })
    expect((await discover.json()) as SsoDiscoverResponse).toEqual({ sso: true, enforced: true, displayName: 'Acme SSO', startPath: conn.startPath })
    const none = await t.request('/api/ee/sso/discover', { method: 'POST', headers: json, body: JSON.stringify({ email: 'out@else.test' }) })
    expect(await none.json()).toEqual({ sso: false, enforced: false, displayName: null, startPath: null })

    // SSO still works for bob, and starting from the ssoStartPath link (by connection id) works too.
    const jar = new CookieJar()
    const start = jar.store(await t.request(conn.startPath))
    const q = idp.authorize(start.headers.get('location')!, { sub: 'bob-sub', email: 'bob@acme.test' })
    const cb = jar.store(await t.request(`/api/ee/sso/callback?${new URLSearchParams(q)}`, { headers: { cookie: jar.header() } }))
    expect(cb.headers.get('location')).toBe(`${APP}/dashboard`)

    // A lapsed entitlement lifts enforcement instead of locking people out.
    await setSubscription(t.deps, ws, { plan: 'free', provider: 'manual' })
    expect((await login('bob@acme.test', 'correct-horse-battery')).status).toBe(200)
  })
})

describe('units', () => {
  it('seals secrets with AES-GCM bound to the row, supports key rotation and requires a key in production', () => {
    const k1 = Buffer.alloc(32, 1).toString('base64')
    const k2 = Buffer.alloc(32, 2).toString('hex')
    const old = loadSecretBox({ QUILLSIGN_SSO_SECRET_KEY: k1 }, true)
    const sealed = old.seal('s3cret', 'ssc_a')
    expect(old.open(sealed, 'ssc_a')).toEqual({ plain: 's3cret', stale: false })
    expect(() => old.open(sealed, 'ssc_b')).toThrow()
    const rotated = loadSecretBox({ QUILLSIGN_SSO_SECRET_KEY: k2, QUILLSIGN_SSO_SECRET_KEY_PREVIOUS: k1 }, true)
    expect(rotated.open(sealed, 'ssc_a')).toEqual({ plain: 's3cret', stale: true })
    const prod = loadSecretBox({}, true)
    expect(prod.configured).toBe(false)
    expect(() => prod.seal('x', 'y')).toThrow(/QUILLSIGN_SSO_SECRET_KEY/)
    expect(loadSecretBox({}, false)).toMatchObject({ configured: true, devKey: true })
    expect(() => loadSecretBox({ QUILLSIGN_SSO_SECRET_KEY: 'short' }, true)).toThrow(/32 bytes/)
  })

  it('normalizes domains and return paths', () => {
    expect(normalizeDomain(' Example.COM. ')).toBe('example.com')
    expect(normalizeDomain('bücher.example')).toBe('xn--bcher-kva.example')
    for (const bad of ['localhost', '10.0.0.1', 'a@b.com', 'http://x.com', 'x.com/path', '-x.com', '']) expect(normalizeDomain(bad)).toBeNull()
    expect(safeReturnTo('/envelopes/1?x=1')).toBe('/envelopes/1?x=1')
    for (const bad of ['//evil.test', '/\\evil.test', 'https://evil.test', 'dashboard', undefined]) expect(safeReturnTo(bad)).toBe('/dashboard')
  })
})

describe('SSO hardening (#209, #215)', () => {
  it('refuses JIT provisioning while the team member removal backfill has failed, until a later run succeeds (#240)', async () => {
    const { owner } = await setup()
    await configured(owner)
    const failing = async () => {
      throw new Error('disk I/O error')
    }
    expect(await prepareTeamRemovalBackfill(t.deps, failing)).toBe(false)
    expect(isSsoJitHeld(t.deps)).toBe(true)
    const erin = { sub: 'erin-sub', email: 'erin@acme.test', email_verified: true, name: 'Erin' }
    const refused = await ssoLogin(erin)
    expect(errorOf(refused.callback)).toBe('not_provisioned')
    expect(events.filter((e) => e.type === 'sso.user_provisioned')).toHaveLength(0)

    expect(await prepareTeamRemovalBackfill(t.deps)).toBe(true)
    expect(isSsoJitHeld(t.deps)).toBe(false)
    const ok = await ssoLogin(erin)
    expect(ok.callback.headers.get('location')).toBe(`${APP}/dashboard`)
  })

  it('does not JIT re-admit a member an admin removed until they accept a new invitation (#209)', async () => {
    const { ws, owner } = await setup()
    await configured(owner)
    const dana = { sub: 'dana-sub', email: 'dana@acme.test', email_verified: true, name: 'Dana' }
    const first = await ssoLogin(dana)
    expect(first.callback.headers.get('location')).toBe(`${APP}/dashboard`)
    const danaId = (await me(first.jar)).body.user.id

    const removed = await t.request(`/api/ee/teams/${ws}/members/${danaId}`, { method: 'DELETE', headers: owner.headers() })
    expect(removed.status).toBe(204)
    const memberOf = async () => (await t.deps.db.select().from(memberships).where(eq(memberships.userId, danaId))).some((m) => m.workspaceId === ws)
    expect(await memberOf()).toBe(false)

    // Valid IdP identity, JIT on, seats free: still refused.
    const back = await ssoLogin(dana)
    expect(errorOf(back.callback)).toBe('not_provisioned')
    expect(await memberOf()).toBe(false)
    expect(events.filter((e) => e.type === 'sso.user_provisioned')).toHaveLength(1)

    // Authorized re-admission: an invitation, accepted by Dana, lifts the block.
    expect((await t.request(`/api/ee/teams/${ws}/invitations`, { method: 'POST', headers: owner.headers(json), body: JSON.stringify({ email: 'dana@acme.test', role: 'member' }) })).status).toBe(201)
    const mail = (await t.outbox({ kind: 'team_invitation', to: 'dana@acme.test' })).at(-1)!
    const token = new URL(mail.meta.links.accept!).searchParams.get('token')!
    const session = (await (await t.request('/api/auth/me', { headers: { cookie: first.jar.header() } })).json()) as { csrfToken: string }
    const accepted = await t.request('/api/ee/invitations/accept', {
      method: 'POST',
      headers: { ...json, cookie: first.jar.header(), 'x-csrf-token': session.csrfToken },
      body: JSON.stringify({ token }),
    })
    expect(accepted.status).toBe(200)
    expect(await memberOf()).toBe(true)
    expect((await ssoLogin(dana)).callback.headers.get('location')).toBe(`${APP}/dashboard`)
  })

  it('requires a fresh client secret when the issuer, client ID or token endpoint changes (#215)', async () => {
    const { ws, owner } = await setup()
    await configured(owner)
    const evil = await createMockIdp({ clientId: CLIENT_ID, clientSecret: 'evil', clock: t.clock, issuer: 'https://evil.test' })
    const real = idp
    idp = { ...real, fetch: (input, init) => (String(input instanceof Request ? input.url : input).startsWith('https://evil.test') ? evil.fetch(input, init) : real.fetch(input, init)) }
    const rowNow = async () => (await t.deps.db.select().from(ssoConnections).where(eq(ssoConnections.workspaceId, ws)))[0]!
    const before = await rowNow()

    const expectRefused = async (body: Record<string, unknown>) => {
      const res = await putConnection(owner, body)
      expect(res.status).toBe(422)
      expect(await res.json()).toMatchObject({ error: { code: 'validation_failed', details: [{ path: 'clientSecret' }] } })
    }
    await expectRefused({ issuer: 'https://evil.test', clientId: CLIENT_ID })
    await expectRefused({ issuer: baseConnection.issuer, clientId: 'other-client' })
    // Token endpoint moved at the IdP (rediscovery yields a different one than stored).
    await t.deps.db.update(ssoConnections).set({ config: { ...before.config, tokenEndpoint: 'https://idp.acme.test/old-token' } }).where(eq(ssoConnections.id, before.id))
    await expectRefused({ issuer: baseConnection.issuer, clientId: CLIENT_ID })
    await t.deps.db.update(ssoConnections).set({ config: before.config }).where(eq(ssoConnections.id, before.id))

    const unchanged = await rowNow()
    expect(unchanged.config).toEqual(before.config)
    expect(unchanged.secretSealed).toBe(before.secretSealed)
    expect(evil.requests.some((r) => r.path === '/token')).toBe(false)

    // Same destination without a secret is still fine; a new destination with a new secret is accepted.
    expect((await putConnection(owner, { issuer: baseConnection.issuer, clientId: CLIENT_ID, displayName: 'Renamed' })).status).toBe(200)
    expect((await putConnection(owner, { issuer: 'https://evil.test', clientId: CLIENT_ID, clientSecret: 'evil' })).status).toBe(200)
    expect((await rowNow()).secretSealed).not.toBe(before.secretSealed)
  })
})

describe('SSO account linking hardening (#203, #204, #205)', () => {
  const userByEmail = async (email: string) => (await t.deps.db.select().from(users).where(eq(users.email, email)))[0]

  it('#203: refuses email-based linking and provisioning unless the IdP positively verified the mailbox', async () => {
    const { owner } = await setup()
    await configured(owner)
    const victim = await seedUser(t.deps, { email: 'cfo@acme.test' })
    await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, victim.userId))

    // An IdP that omits email_verified (e.g. lets users type any address) cannot claim an existing account...
    const takeover = await ssoLogin({ sub: 'attacker-sub', email: 'cfo@acme.test', email_verified: null })
    expect(errorOf(takeover.callback)).toBe('email_unverified')
    expect((await me(takeover.jar)).status).toBe(401)
    // ...nor provision a new one, even with the address only in userinfo.
    expect(errorOf((await ssoLogin({ sub: 'n1', email: 'new@acme.test', email_verified: null })).callback)).toBe('email_unverified')
    idp.tamper = { emailOnlyInUserinfo: true }
    expect(errorOf((await ssoLogin({ sub: 'n2', email: 'new@acme.test', email_verified: null })).callback)).toBe('email_unverified')
    idp.tamper = {}
    expect(await userByEmail('new@acme.test')).toBeUndefined()
    expect(await t.deps.db.select().from(ssoIdentities)).toHaveLength(0)
    expect(events.filter((e) => e.type === 'auth.sso_login_failed').map((e) => e.data?.reason)).toEqual(['email_unverified', 'email_unverified', 'email_unverified'])

    // Positive proof links; afterwards the (issuer, subject) link alone identifies the person.
    const linked = await ssoLogin({ sub: 'cfo-sub', email: 'cfo@acme.test' })
    expect((await me(linked.jar)).body.user.id).toBe(victim.userId)
    const again = await ssoLogin({ sub: 'cfo-sub', email: 'cfo@acme.test', email_verified: null })
    expect((await me(again.jar)).body.user.id).toBe(victim.userId)
  })

  it('#204: a pre-registered unverified account is taken over with its sessions, API keys and password revoked', async () => {
    const { owner } = await setup()
    await configured(owner)
    // The attacker registers the employee's address before SSO enrollment (never verified) and mints credentials.
    const squat = await t.request('/api/auth/signup', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ name: 'Squatter', email: 'emp@acme.test', password: 'attacker-password-1' }),
    })
    expect(squat.status).toBe(201)
    const squatJar = new CookieJar()
    squatJar.store(squat)
    expect((await me(squatJar)).status).toBe(200)
    const before = (await userByEmail('emp@acme.test'))!
    expect(before.emailVerifiedAt).toBeNull()
    const personal = (await me(squatJar)).body.workspaces[0]!.id
    await t.deps.db.insert(apiKeys).values({ id: newId('key'), workspaceId: personal, createdBy: before.id, name: 'backdoor', prefix: 'abcdefgh', keyHash: 'h'.repeat(64), createdAt: t.clock() })

    // The genuine employee's first SSO login.
    const { callback, jar } = await ssoLogin({ sub: 'emp-sub', email: 'emp@acme.test', name: 'Employee' })
    expect(callback.headers.get('location')).toBe(`${APP}/dashboard`)
    expect((await me(jar)).body.user).toMatchObject({ id: before.id, emailVerified: true })

    const after = (await userByEmail('emp@acme.test'))!
    expect(after.passwordHash).not.toBe(before.passwordHash)
    expect(after.emailVerifiedAt).not.toBeNull()
    expect((await me(squatJar)).status).toBe(401) // the squatter's session is gone
    const [key] = await t.deps.db.select().from(apiKeys).where(eq(apiKeys.createdBy, before.id))
    expect(key!.revokedAt).not.toBeNull()
    const login = await t.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ email: 'emp@acme.test', password: 'attacker-password-1' }) })
    expect(login.status).toBe(401)
    expect(events.find((e) => e.type === 'auth.email_verified')).toMatchObject({ data: { method: 'sso', credentialsRevoked: true }, target: { id: before.id } })
  })

  it('#204: a verified account is linked without touching its credentials', async () => {
    const { owner } = await setup()
    await configured(owner)
    const amy = await seedUser(t.deps, { email: 'amy@acme.test' })
    await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, amy.userId))
    const { jar } = await ssoLogin({ sub: 'amy-sub', email: 'amy@acme.test' })
    expect((await me(jar)).body.user.id).toBe(amy.userId)
    expect((await t.request('/api/auth/me', { headers: amy.headers() })).status).toBe(200)
    expect(events.some((e) => e.type === 'auth.email_verified')).toBe(false)
  })

  it('#205: links are bound to the issuer; after an issuer change a reused subject does not resolve to the old user', async () => {
    const { owner } = await setup()
    await configured(owner)
    const fox = await ssoLogin({ sub: 'sub-1', email: 'fox@acme.test' })
    const foxId = (await me(fox.jar)).body.user.id
    expect((await t.deps.db.select().from(ssoIdentities))[0]).toMatchObject({ issuer: 'https://idp.acme.test', subject: 'sub-1', userId: foxId })

    // The admin moves the connection to a different IdP, which happens to reuse subject "sub-1" for someone else.
    idp = await createMockIdp({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, clock: t.clock, issuer: 'https://idp2.acme.test' })
    expect((await putConnection(owner, { ...baseConnection, issuer: 'https://idp2.acme.test' })).status).toBe(200)

    // Without a verified email the reused subject gets nothing (no silent mapping to Fox).
    expect(errorOf((await ssoLogin({ sub: 'sub-1', email: 'walter@acme.test', email_verified: null })).callback)).toBe('email_unverified')
    // With one it is a fresh, verified relink to the asserted person, never Fox's account.
    const walter = await ssoLogin({ sub: 'sub-1', email: 'walter@acme.test' })
    const walterId = (await me(walter.jar)).body.user.id
    expect(walterId).not.toBe(foxId)
    expect((await me(walter.jar)).body.user.email).toBe('walter@acme.test')
    // Fox relinks under the new issuer through his verified email.
    const foxAgain = await ssoLogin({ sub: 'fox-new', email: 'fox@acme.test' })
    expect((await me(foxAgain.jar)).body.user.id).toBe(foxId)
    const links = await t.deps.db.select().from(ssoIdentities)
    expect(links.map((l) => [l.issuer, l.subject, l.userId]).sort()).toEqual(
      [
        ['https://idp.acme.test', 'sub-1', foxId],
        ['https://idp2.acme.test', 'fox-new', foxId],
        ['https://idp2.acme.test', 'sub-1', walterId],
      ].sort(),
    )
  })

  it('#205: rejects over-long subjects instead of truncating them into a shared prefix', async () => {
    const { owner } = await setup()
    await configured(owner)
    expect(errorOf((await ssoLogin({ sub: 'a'.repeat(256), email: 'long@acme.test' })).callback)).toBe('token_invalid')
    expect(await userByEmail('long@acme.test')).toBeUndefined()
  })
})

describe('SSO claim source and secret re-seal (#223, #229)', () => {
  it('#223: takes email_verified only from the response that supplied the email', async () => {
    const { owner } = await setup()
    await configured(owner)
    // ID token says verified but carries no email; UserInfo supplies the email without a flag: not proof.
    idp.tamper = { emailOnlyInUserinfo: true, claims: { email_verified: true } }
    expect(errorOf((await ssoLogin({ sub: 'm1', email: 'mixed@acme.test', email_verified: null })).callback)).toBe('email_unverified')
    // UserInfo explicitly says unverified: the ID token's true does not override it.
    expect(errorOf((await ssoLogin({ sub: 'm2', email: 'mixed@acme.test', email_verified: false })).callback)).toBe('email_unverified')
    // UserInfo's own positive flag is accepted.
    expect((await ssoLogin({ sub: 'm3', email: 'mixed@acme.test', email_verified: true })).callback.headers.get('location')).toBe(`${APP}/dashboard`)
    idp.tamper = {}
  })

  it('#229: re-seals a stale secret only if the row is unchanged since it was read', async () => {
    const k1 = Buffer.alloc(32, 7).toString('base64')
    const k2 = Buffer.alloc(32, 8).toString('base64')
    const { ws, owner } = await setup({ env: { QUILLSIGN_SECRET_KEY: k2, QUILLSIGN_SECRET_KEY_PREVIOUS: k1 } })
    await configured(owner)
    const oldBox = loadSecretBox({ QUILLSIGN_SECRET_KEY: k1 }, true)
    const newBox = loadSecretBox({ QUILLSIGN_SECRET_KEY: k2 }, true)
    const row = async () => (await t.deps.db.select().from(ssoConnections).where(eq(ssoConnections.workspaceId, ws)))[0]!
    const { id } = await row()
    const staleSeal = oldBox.seal(CLIENT_SECRET, id)

    // Unchanged row: the stale secret is re-sealed under the current key.
    await t.deps.db.update(ssoConnections).set({ secretSealed: staleSeal }).where(eq(ssoConnections.id, id))
    expect((await ssoLogin({ sub: 'r1', email: 'rae@acme.test' })).callback.headers.get('location')).toBe(`${APP}/dashboard`)
    const resealed = (await row()).secretSealed!
    expect(resealed).not.toBe(staleSeal)
    expect(newBox.open(resealed, id)).toEqual({ plain: CLIENT_SECRET, stale: false })

    // A provider edit lands between the read and the re-seal: it must survive.
    await t.deps.db.update(ssoConnections).set({ secretSealed: staleSeal }).where(eq(ssoConnections.id, id))
    const editedSeal = newBox.seal('rotated-by-admin', id)
    const db = t.deps.db
    const original = db.update.bind(db)
    let raced = false
    ;(db as { update: typeof db.update }).update = ((table: Parameters<typeof db.update>[0]) => {
      if (table === ssoConnections && !raced) {
        raced = true
        return {
          set: (values: Record<string, unknown>) => ({
            where: async (cond: Parameters<ReturnType<ReturnType<typeof db.update>['set']>['where']>[0]) => {
              await original(ssoConnections).set({ secretSealed: editedSeal, updatedAt: new Date(t.clock().getTime() + 1000) }).where(eq(ssoConnections.id, id))
              return original(ssoConnections).set(values).where(cond)
            },
          }),
        }
      }
      return original(table)
    }) as typeof db.update
    try {
      await ssoLogin({ sub: 'r2', email: 'rae2@acme.test' })
    } finally {
      ;(db as { update: typeof db.update }).update = original
    }
    expect(raced).toBe(true)
    expect((await row()).secretSealed).toBe(editedSeal)
  })
})

describe('IdP egress guard follows deployment mode, not NODE_ENV (#228)', () => {
  const probe = async (overrides: { mode: 'cloud'; nodeEnv: 'development' }, env: Record<string, string> = {}) => {
    const fetchSpy: string[] = []
    const app = await createTestApp(overrides, {
      plugins: [
        createEePlugin({
          env,
          fetch: async (input) => (fetchSpy.push(String(input)), new Response('{}')),
          sso: { resolver: async () => [{ address: '169.254.169.254', family: 4 }] },
        }),
      ],
    })
    t = app
    const ws = await teamWorkspace('Probe')
    await setSubscription(app.deps, ws, { plan: 'enterprise', provider: 'manual' })
    const owner = await seedUser(app.deps, { workspaceId: ws, role: 'owner' })
    const res = await putConnection(owner, { issuer: 'https://idp.metadata.example', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, displayName: 'X' })
    return { res, fetchSpy }
  }

  it('cloud + NODE_ENV=development: the resolved metadata address is refused and the injected fetch is never used', async () => {
    const { res, fetchSpy } = await probe({ mode: 'cloud', nodeEnv: 'development' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(await res.json())).toMatch(/not allowed/)
    expect(fetchSpy).toEqual([])
  })


  it('the guard is keyed on deployment mode; self-host opts in with SSO_BLOCK_PRIVATE_IDP=1', () => {
    expect(idpEgressGuarded('cloud', {})).toBe(true)
    expect(idpEgressGuarded('cloud', { NODE_ENV: 'development' })).toBe(true)
    expect(idpEgressGuarded('selfhost', {})).toBe(false)
    expect(idpEgressGuarded('selfhost', { SSO_BLOCK_PRIVATE_IDP: '1' })).toBe(true)
  })
})
