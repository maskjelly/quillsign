import type { ApiKey, CreateApiKeyResponse, Entitlements } from '@quillsign/core'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestApp, seedUser, type TestApp } from '../../testing'
import { setOverride } from '../entitlements/service'

let t: TestApp
afterEach(() => t?.close())

const json = { 'content-type': 'application/json' }
const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

async function createKey(t: TestApp, u: Awaited<ReturnType<typeof seedUser>>, name = 'CI') {
  const res = await t.request('/api/api-keys', { method: 'POST', headers: u.headers(json), body: JSON.stringify({ name }) })
  expect(res.status).toBe(201)
  return (await res.json()) as CreateApiKeyResponse
}

const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` })

describe('API keys', () => {
  it('creates a key shown once, lists it without the secret, and authenticates with it', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps, { name: 'Dana Ruiz', email: 'dana@example.com' })
    const created = await createKey(t, u)
    expect(created.secret).toMatch(/^qs_[A-Za-z0-9_-]{43}$/)
    expect(created.apiKey.prefix).toBe(created.secret.slice(3, 11))
    expect(created.apiKey.createdBy).toEqual({ id: u.userId, name: 'Dana Ruiz', email: 'dana@example.com' })

    const list = (await (await t.request('/api/api-keys', { headers: u.headers() })).json()) as { items: ApiKey[] }
    expect(list.items).toHaveLength(1)
    expect(JSON.stringify(list)).not.toContain(created.secret)
    expect(list.items[0]!.lastUsedAt).toBeNull()

    // Bearer auth works on a user endpoint without cookies or CSRF.
    const ent = await t.app.request('/api/entitlements', { headers: bearer(created.secret) })
    expect(ent.status).toBe(200)
    expect(((await ent.json()) as Entitlements).plan.id).toBe('community')

    const after = (await (await t.request('/api/api-keys', { headers: u.headers() })).json()) as { items: ApiKey[] }
    expect(after.items[0]!.lastUsedAt).toBe(t.clock().toISOString())
  })

  it('API-key mutations skip CSRF (no cookie, no X-CSRF-Token, no Origin)', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const { secret } = await createKey(t, u)
    // A key cannot manage keys: forbidden rather than csrf_failed proves CSRF was skipped and the session gate ran.
    const res = await t.app.request('/api/api-keys', { method: 'POST', headers: { ...bearer(secret), ...json }, body: JSON.stringify({ name: 'x' }) })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('forbidden')
  })

  it('keys cannot list, create or revoke keys (session only)', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const { secret, apiKey } = await createKey(t, u)
    for (const [method, path] of [
      ['GET', '/api/api-keys'],
      ['DELETE', `/api/api-keys/${apiKey.id}`],
    ] as const) {
      const res = await t.app.request(path, { method, headers: bearer(secret) })
      expect(res.status, `${method} ${path}`).toBe(403)
    }
  })

  it('revoked keys are 401; revoke is 204 then 404; foreign keys are 404', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const other = await seedUser(t.deps)
    const { secret, apiKey } = await createKey(t, u)

    const foreign = await t.request(`/api/api-keys/${apiKey.id}`, { method: 'DELETE', headers: other.headers() })
    expect(foreign.status).toBe(404)

    const del = await t.request(`/api/api-keys/${apiKey.id}`, { method: 'DELETE', headers: u.headers() })
    expect(del.status).toBe(204)
    expect((await t.request(`/api/api-keys/${apiKey.id}`, { method: 'DELETE', headers: u.headers() })).status).toBe(404)

    const res = await t.app.request('/api/entitlements', { headers: bearer(secret) })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('Bearer')
    const list = (await (await t.request('/api/api-keys', { headers: u.headers() })).json()) as { items: ApiKey[] }
    expect(list.items).toHaveLength(0)
  })

  it('malformed or unknown Authorization is 401 even with a valid session cookie', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    for (const value of ['Bearer nope', 'Basic abc', `Bearer qs_${'A'.repeat(43)}`]) {
      const res = await t.request('/api/entitlements', { headers: u.headers({ authorization: value }) })
      expect(res.status, value).toBe(401)
    }
  })

  it('CSRF still applies to cookie-authenticated key creation', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const res = await t.request('/api/api-keys', {
      method: 'POST',
      headers: { cookie: `qs_session=${u.sessionToken}`, ...json },
      body: JSON.stringify({ name: 'x' }),
    })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('csrf_failed')
  })

  it('validates the name and blocks viewers', async () => {
    t = await createTestApp()
    const u = await seedUser(t.deps)
    const bad = await t.request('/api/api-keys', { method: 'POST', headers: u.headers(json), body: JSON.stringify({ name: '  ' }) })
    expect(bad.status).toBe(422)
    const viewer = await seedUser(t.deps, { role: 'viewer', workspaceId: u.workspaceId })
    const res = await t.request('/api/api-keys', { method: 'POST', headers: viewer.headers(json), body: JSON.stringify({ name: 'v' }) })
    expect(res.status).toBe(403)
  })

  it('enforces api_requests_per_day per workspace with 429 and Retry-After until UTC midnight', async () => {
    t = await createTestApp({ mode: 'cloud' }, { clockStart: '2026-12-24T23:00:00.000Z' })
    const u = await seedUser(t.deps)
    await setOverride(t.deps, u.workspaceId, 'api_requests_per_day', 2)
    const { secret } = await createKey(t, u)
    expect((await t.app.request('/api/entitlements', { headers: bearer(secret) })).status).toBe(200)
    const second = await t.app.request('/api/entitlements', { headers: bearer(secret) })
    expect(second.headers.get('x-ratelimit-remaining')).toBe('0')
    const third = await t.app.request('/api/entitlements', { headers: bearer(secret) })
    expect(third.status).toBe(429)
    expect(third.headers.get('retry-after')).toBe('3600')
    t.clock.advance(3600_000) // next UTC day
    expect((await t.app.request('/api/entitlements', { headers: bearer(secret) })).status).toBe(200)
  })
})
