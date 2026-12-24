import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Entitlements } from '@quillsign/core'
import { createTestApp, seedUser, type TestApp } from '@quillsign/server/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { checkLicense, encodeLicense, loadPublicKey, type LicensePayload } from './license'
import { DEV_PUBLIC_KEY, trustedLicenseKeys } from './keys'

const here = path.dirname(fileURLToPath(import.meta.url))
const DEV_PRIVATE = readFileSync(path.join(here, '../../dev/license-dev.private.pem'), 'utf8')
const NOW = new Date('2026-12-24T10:00:00.000Z')

const payload = (over: Partial<LicensePayload> = {}): LicensePayload => ({
  licensee: 'Acme Corp',
  plan: 'enterprise',
  seats: 25,
  issuedAt: '2026-12-01T00:00:00.000Z',
  expiresAt: '2027-12-01T00:00:00.000Z',
  ...over,
})

describe('license keys (offline Ed25519)', () => {
  const trusted = [loadPublicKey(DEV_PUBLIC_KEY)]

  it('round-trips a valid key', () => {
    const key = encodeLicense(payload(), DEV_PRIVATE)
    expect(key).toMatch(/^qsl1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect(checkLicense(key, trusted, NOW)).toEqual({ status: 'valid', payload: payload() })
  })

  it('rejects tampered payloads, foreign signers and garbage', () => {
    const key = encodeLicense(payload(), DEV_PRIVATE)
    const [prefix, , sig] = key.split('.')
    const forged = `${prefix}.${Buffer.from(JSON.stringify(payload({ seats: 9999 }))).toString('base64url')}.${sig}`
    expect(checkLicense(forged, trusted, NOW).status).toBe('invalid')

    const other = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    expect(checkLicense(encodeLicense(payload(), other), trusted, NOW)).toMatchObject({ status: 'invalid' })

    for (const junk of ['', 'qsl1', 'qsl2.a.b', 'qsl1..', 'qsl1.a.b', 'qsl1.!!.??']) {
      expect(checkLicense(junk, trusted, NOW).status, junk).toBe('invalid')
    }
  })

  it('reports expired and not-yet-valid keys', () => {
    expect(checkLicense(encodeLicense(payload({ expiresAt: '2026-12-01T00:00:00.000Z', issuedAt: '2025-12-01T00:00:00.000Z' }), DEV_PRIVATE), trusted, NOW).status).toBe('expired')
    expect(checkLicense(encodeLicense(payload({ issuedAt: '2027-01-01T00:00:00.000Z' }), DEV_PRIVATE), trusted, NOW).status).toBe('not_yet_valid')
  })

  it('production trusts only the production key (the dev key is never trusted there)', () => {
    expect(trustedLicenseKeys({ isProduction: true, overridePublicKey: DEV_PUBLIC_KEY })).toHaveLength(0)
    expect(trustedLicenseKeys({ isProduction: false, overridePublicKey: null })).toHaveLength(1)
  })
})

describe('ee entitlement provider (self-host)', () => {
  let t: TestApp
  afterEach(() => t?.close())

  async function entitlementsWith(licenseKey: string | null, clockStart = NOW) {
    t = await createTestApp({ mode: 'selfhost', licenseKey }, { plugins: [createEePlugin({ env: {} })], clockStart })
    const u = await seedUser(t.deps)
    const res = await t.request('/api/entitlements', { headers: u.headers() })
    expect(res.status).toBe(200)
    return (await res.json()) as Entitlements
  }

  it('no license key: community, no warning', async () => {
    const ent = await entitlementsWith(null)
    expect(ent).toMatchObject({ plan: { id: 'community' }, source: 'community', license: null, warning: null })
  })

  it('valid key unlocks enterprise features with license info', async () => {
    const ent = await entitlementsWith(encodeLicense(payload(), DEV_PRIVATE))
    expect(ent.plan.id).toBe('enterprise')
    expect(ent.source).toBe('license')
    expect(ent.features.branding && ent.features.sso && ent.features.white_label).toBe(true)
    expect(ent.limits.envelopes_per_month).toBeNull()
    expect(ent.license).toEqual({ licensee: 'Acme Corp', expiresAt: '2027-12-01T00:00:00.000Z' })
    expect(ent.warning).toBeNull()
  })

  it('a license scoped with features grants only those', async () => {
    const ent = await entitlementsWith(encodeLicense(payload({ features: ['branding'] }), DEV_PRIVATE))
    expect(ent.plan.id).toBe('enterprise')
    expect(ent.features.branding).toBe(true)
    expect(ent.features.sso).toBe(false)
    expect(ent.features.webhooks).toBe(true)
  })

  it('warns (without blocking) when the instance has more users than licensed seats', async () => {
    const ent = await entitlementsWith(encodeLicense(payload({ seats: 1 }), DEV_PRIVATE))
    expect(ent.plan.id).toBe('enterprise')
    expect(ent.warning).toBeNull() // one user so far
    await seedUser(t.deps)
    t.clock.advance(61_000) // past the cached user count
    const u = await seedUser(t.deps)
    const again = (await (await t.request('/api/entitlements', { headers: u.headers() })).json()) as Entitlements
    expect(again.plan.id).toBe('enterprise')
    expect(again.warning).toBe('This instance has 3 users but the license covers 1 seat. Contact Quillsign to add seats.')
  })

  it('invalid key falls back to community with a visible warning', async () => {
    const ent = await entitlementsWith('qsl1.bm9wZQ.bm9wZQ')
    expect(ent.plan.id).toBe('community')
    expect(ent.features.branding).toBe(false)
    expect(ent.warning).toMatch(/not valid.*running as Community/)
  })

  it('expired key falls back to community; expiry is re-checked while running', async () => {
    const ent = await entitlementsWith(encodeLicense(payload({ expiresAt: '2026-12-20T00:00:00.000Z' }), DEV_PRIVATE))
    expect(ent.plan.id).toBe('community')
    expect(ent.warning).toBe('License expired on 2026-12-20; running as Community.')

    await t.close()
    const soon = await entitlementsWith(encodeLicense(payload({ expiresAt: '2027-01-03T10:00:00.000Z' }), DEV_PRIVATE))
    expect(soon.plan.id).toBe('enterprise')
    expect(soon.warning).toMatch(/expires on 2027-01-03 \(in 10 days\)/)
    t.clock.set('2027-01-04T00:00:00.000Z')
    const u = await seedUser(t.deps)
    const later = (await (await t.request('/api/entitlements', { headers: u.headers() })).json()) as Entitlements
    expect(later.plan.id).toBe('community')
  })
})

describe('cloud plan assignment (PUT /api/ee/admin/workspaces/:id/plan)', () => {
  let t: TestApp
  afterEach(() => t?.close())
  const json = { 'content-type': 'application/json' }

  it('instance admin assigns a plan; the workspace gets its entitlements', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
    const admin = await seedUser(t.deps, { isInstanceAdmin: true })
    const customer = await seedUser(t.deps)
    const res = await t.request(`/api/ee/admin/workspaces/${customer.workspaceId}/plan`, {
      method: 'PUT',
      headers: admin.headers(json),
      body: JSON.stringify({ plan: 'team', seats: 3 }),
    })
    expect(res.status).toBe(200)
    const ent = (await res.json()) as Entitlements
    expect(ent).toMatchObject({ plan: { id: 'team', name: 'Team' }, source: 'subscription' })
    expect(ent.limits.envelopes_per_month).toBe(1500)

    const mine = (await (await t.request('/api/entitlements', { headers: customer.headers() })).json()) as Entitlements
    expect(mine.plan.id).toBe('team')
    expect(mine.features.teams).toBe(true)
  })

  it('refuses non-admins, unknown workspaces, bad plans and self-host mode', async () => {
    t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
    const admin = await seedUser(t.deps, { isInstanceAdmin: true })
    const user = await seedUser(t.deps)
    const put = (who: typeof admin, ws: string, body: unknown) =>
      t.request(`/api/ee/admin/workspaces/${ws}/plan`, { method: 'PUT', headers: who.headers(json), body: JSON.stringify(body) })
    expect((await put(user, user.workspaceId, { plan: 'pro' })).status).toBe(403)
    expect((await put(admin, 'ws_missing', { plan: 'pro' })).status).toBe(404)
    expect((await put(admin, user.workspaceId, { plan: 'community' })).status).toBe(422)
    await t.close()

    t = await createTestApp({ mode: 'selfhost' }, { plugins: [createEePlugin({ env: {} })] })
    const selfAdmin = await seedUser(t.deps, { isInstanceAdmin: true })
    expect((await put(selfAdmin, selfAdmin.workspaceId, { plan: 'pro' })).status).toBe(409)
  })
})
