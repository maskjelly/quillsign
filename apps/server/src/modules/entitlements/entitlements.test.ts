import { newId, type Entitlements } from '@quillsign/core'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestApp, seedUser, type TestApp } from '../../testing'
import { envelopes } from '../envelopes/schema'
import { assertCanSend, entitlementsFor, setOverride, setSubscription } from './service'

let t: TestApp
afterEach(() => t?.close())

async function sentEnvelopes(t: TestApp, workspaceId: string, createdBy: string, n: number, sentAt: Date) {
  for (let i = 0; i < n; i++) {
    await t.deps.db.insert(envelopes).values({
      id: newId('env'),
      workspaceId,
      createdBy,
      title: `Envelope ${i}`,
      status: 'sent',
      sentAt,
      createdAt: sentAt,
      updatedAt: sentAt,
    })
  }
}

describe('entitlements: self-host community (no ee plugin)', () => {
  it('GET /api/entitlements returns community with no quotas', async () => {
    t = await createTestApp({ mode: 'selfhost' })
    const u = await seedUser(t.deps)
    const res = await t.request('/api/entitlements', { headers: u.headers() })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Entitlements
    expect(body.plan).toEqual({ id: 'community', name: 'Community' })
    expect(body.source).toBe('community')
    expect(body.features.branding).toBe(false)
    expect(body.features.webhooks).toBe(true)
    expect(Object.values(body.limits).every((v) => v === null)).toBe(true)
    expect(body.usage).toEqual({ envelopes_per_month: 0, templates: 0 })
    expect(body.license).toBeNull()
    expect(body.warning).toBeNull()
  })

  it('never blocks sending on community, however many envelopes', async () => {
    t = await createTestApp({ mode: 'selfhost' })
    const u = await seedUser(t.deps)
    await sentEnvelopes(t, u.workspaceId, u.userId, 50, t.clock())
    await expect(assertCanSend(t.deps, u.workspaceId, { signerCount: 500 })).resolves.toBeUndefined()
  })

  it('requires sign-in', async () => {
    t = await createTestApp()
    const res = await t.request('/api/entitlements')
    expect(res.status).toBe(401)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthenticated')
  })
})

describe('entitlements: cloud plans', () => {
  it('defaults to free and counts envelopes sent this UTC month only', async () => {
    t = await createTestApp({ mode: 'cloud' }, { clockStart: '2026-12-24T10:00:00.000Z' })
    const u = await seedUser(t.deps)
    await sentEnvelopes(t, u.workspaceId, u.userId, 3, new Date('2026-12-02T00:00:00.000Z'))
    await sentEnvelopes(t, u.workspaceId, u.userId, 4, new Date('2026-11-30T23:59:59.000Z')) // last month
    const body = (await (await t.request('/api/entitlements', { headers: u.headers() })).json()) as Entitlements
    expect(body.plan.id).toBe('free')
    expect(body.source).toBe('subscription')
    expect(body.limits.envelopes_per_month).toBe(10)
    expect(body.usage.envelopes_per_month).toBe(3)
  })

  it('free plan soft limit: the 11th envelope this month is refused with 402 quota_exceeded', async () => {
    t = await createTestApp({ mode: 'cloud' })
    const u = await seedUser(t.deps)
    await sentEnvelopes(t, u.workspaceId, u.userId, 9, t.clock())
    await expect(assertCanSend(t.deps, u.workspaceId, { signerCount: 1 })).resolves.toBeUndefined()
    await sentEnvelopes(t, u.workspaceId, u.userId, 1, t.clock())
    const err = await assertCanSend(t.deps, u.workspaceId, { signerCount: 1 }).catch((e) => e)
    expect(err).toMatchObject({ code: 'quota_exceeded', status: 402, details: { key: 'envelopes_per_month', limit: 10, used: 10 } })
  })

  it('free plan: more than 10 signers per envelope is refused', async () => {
    t = await createTestApp({ mode: 'cloud' })
    const u = await seedUser(t.deps)
    const err = await assertCanSend(t.deps, u.workspaceId, { signerCount: 11 }).catch((e) => e)
    expect(err).toMatchObject({ code: 'quota_exceeded', details: { key: 'signers_per_envelope', limit: 10 } })
  })

  it('assigned subscription plan, pooled team seats, canceled falls back to free', async () => {
    t = await createTestApp({ mode: 'cloud' })
    const u = await seedUser(t.deps)
    await setSubscription(t.deps, u.workspaceId, { plan: 'team', seats: 4, provider: 'manual' })
    let ent = await entitlementsFor(t.deps, u.workspaceId)
    expect(ent.plan).toBe('team')
    expect(ent.has('teams')).toBe(true)
    expect(ent.limit('envelopes_per_month')).toBe(2000)
    await setSubscription(t.deps, u.workspaceId, { plan: 'team', status: 'canceled', provider: 'manual' })
    ent = await entitlementsFor(t.deps, u.workspaceId)
    expect(ent.plan).toBe('free')
  })

  it('overrides win over the plan', async () => {
    t = await createTestApp({ mode: 'cloud' })
    const u = await seedUser(t.deps)
    await setOverride(t.deps, u.workspaceId, 'branding', true, 'beta tester')
    await setOverride(t.deps, u.workspaceId, 'envelopes_per_month', 25)
    const ent = await entitlementsFor(t.deps, u.workspaceId)
    expect(ent.has('branding')).toBe(true)
    expect(ent.limit('envelopes_per_month')).toBe(25)
    await setOverride(t.deps, u.workspaceId, 'branding', undefined)
    expect((await entitlementsFor(t.deps, u.workspaceId)).has('branding')).toBe(false)
  })
})
