import type { ApiError, AuditTrail, EnvelopeRetention, LegalHold, LegalHoldListItem, RetentionPolicyView } from '@quillsign/core'
import { setOverride, setSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, runRetention, seedFinishedEnvelope, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { orgAuditEvents } from '../org-audit/schema'
import { applyPolicy, placeHold as placeHoldDirect } from './service'

// ee retention policies + legal hold (task #100). The community job does the purging; the hook decides.

const DAY = 86_400_000
const JSON_HEADERS = { 'content-type': 'application/json' }

let t: TestApp
afterEach(() => t?.close())

async function setup(plan: 'free' | 'enterprise' = 'enterprise') {
  t = await createTestApp({ mode: 'cloud', retentionWarningDays: 0 }, { plugins: [createEePlugin({ env: {} })] })
  const owner = await seedUser(t.deps, { name: 'Olive Owner', email: 'olive@example.com' })
  await setSubscription(t.deps, owner.workspaceId, { plan, provider: 'manual' })
  return owner
}

const daysAgo = (n: number) => new Date(t.clock().getTime() - n * DAY)

const putPolicy = (u: SeededUser, body: unknown) => t.request('/api/ee/retention/policy', { method: 'PUT', headers: u.headers(JSON_HEADERS), body: JSON.stringify(body) })
const placeHold = (u: SeededUser, envelopeId: string, reason = 'Matter 2026-117') =>
  t.request(`/api/ee/retention/envelopes/${envelopeId}/hold`, { method: 'PUT', headers: u.headers(JSON_HEADERS), body: JSON.stringify({ reason }) })
const releaseHold = (u: SeededUser, envelopeId: string, body?: unknown) =>
  t.request(`/api/ee/retention/envelopes/${envelopeId}/hold`, { method: 'DELETE', headers: u.headers(body ? JSON_HEADERS : {}), body: body ? JSON.stringify(body) : undefined })
const envelopeRetention = async (u: SeededUser, id: string) => (await (await t.request(`/api/envelopes/${id}/retention`, { headers: u.headers() })).json()) as EnvelopeRetention

async function json<T>(res: Response, status: number): Promise<T> {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  return JSON.parse(text) as T
}

async function orgEvents(workspaceId: string) {
  return t.deps.db.select().from(orgAuditEvents).where(eq(orgAuditEvents.workspaceId, workspaceId))
}

describe('applyPolicy (pure)', () => {
  it('a policy can shorten the plan window, never lengthen it', () => {
    const unlimited = { days: null, source: 'plan' as const }
    const free = { days: 365, source: 'plan' as const }
    expect(applyPolicy(unlimited, { mode: 'days', days: 30 })).toEqual({ days: 30, source: 'policy' })
    expect(applyPolicy(unlimited, { mode: 'forever', days: null })).toEqual({ days: null, source: 'policy' })
    expect(applyPolicy(free, { mode: 'days', days: 30 })).toEqual({ days: 30, source: 'policy' })
    expect(applyPolicy(free, { mode: 'days', days: 1000 })).toEqual(free)
    expect(applyPolicy(free, { mode: 'forever', days: null })).toEqual(free)
    expect(applyPolicy(free, { mode: 'plan', days: null })).toEqual(free)
    expect(applyPolicy(unlimited, { mode: 'days', days: 0 })).toEqual(unlimited)
    expect(applyPolicy(free, null)).toEqual(free)
  })
})

describe('retention policy API', () => {
  it('Enterprise: set a 30-day policy (history + org audit), the job purges by it, then restore the plan default', async () => {
    const owner = await setup()
    const initial = await json<RetentionPolicyView>(await t.request('/api/ee/retention/policy', { headers: owner.headers() }), 200)
    expect(initial).toMatchObject({ policy: null, history: [], effective: { retentionDays: null, source: 'plan', canSetPolicy: true, canPlaceLegalHold: true } })

    const old = await seedFinishedEnvelope(t.deps, { workspaceId: owner.workspaceId, userId: owner.userId, finishedAt: daysAgo(31) })
    const recent = await seedFinishedEnvelope(t.deps, { workspaceId: owner.workspaceId, userId: owner.userId, finishedAt: daysAgo(5) })
    expect((await runRetention(t.deps)).purged).toEqual([]) // unlimited before the policy

    const view = await json<RetentionPolicyView>(await putPolicy(owner, { mode: 'days', days: 30 }), 200)
    expect(view.policy).toMatchObject({ mode: 'days', days: 30, createdBy: { id: owner.userId, label: 'Olive Owner <olive@example.com>' } })
    expect(view.effective).toMatchObject({ retentionDays: 30, source: 'policy', planRetentionDays: null })
    expect(view.history).toHaveLength(1)
    const events = await orgEvents(owner.workspaceId)
    expect(events.find((e) => e.type === 'retention.policy_updated')).toMatchObject({ actorUserId: owner.userId, data: { mode: 'days', days: 30, previous: { mode: 'plan', days: null } } })

    const r = await runRetention(t.deps)
    expect(r.purged).toEqual([{ envelopeId: old.envelopeId, workspaceId: owner.workspaceId }])
    expect(await envelopeRetention(owner, old.envelopeId)).toMatchObject({ state: 'purged', source: 'policy', retentionDays: 30 })
    expect(await envelopeRetention(owner, recent.envelopeId)).toMatchObject({ state: 'scheduled', source: 'policy', purgeAfter: new Date(daysAgo(5).getTime() + 30 * DAY).toISOString() })
    expect((await orgEvents(owner.workspaceId)).find((e) => e.type === 'retention.envelope_purged')).toMatchObject({ targetId: old.envelopeId, actorType: 'system' })

    const forever = await json<RetentionPolicyView>(await putPolicy(owner, { mode: 'forever' }), 200)
    expect(forever.effective).toMatchObject({ retentionDays: null, source: 'policy' })
    expect(await envelopeRetention(owner, recent.envelopeId)).toMatchObject({ state: 'retained' })
    const back = await json<RetentionPolicyView>(await putPolicy(owner, { mode: 'plan' }), 200)
    expect(back.policy).toBeNull()
    expect(back.history.map((h) => h.mode)).toEqual(['plan', 'forever', 'days'])
  })

  it('validation, roles and entitlement', async () => {
    const owner = await setup('free')
    const member = await seedUser(t.deps, { workspaceId: owner.workspaceId, role: 'member' })
    const locked = await json<ApiError>(await putPolicy(owner, { mode: 'days', days: 30 }), 402)
    expect(locked.error).toMatchObject({ code: 'feature_locked', details: { feature: 'retention_policies' } })
    const view = await json<RetentionPolicyView>(await t.request('/api/ee/retention/policy', { headers: member.headers() }), 200)
    expect(view.effective).toMatchObject({ retentionDays: 365, source: 'plan', canSetPolicy: false })

    await setSubscription(t.deps, owner.workspaceId, { plan: 'enterprise', provider: 'manual' })
    expect((await putPolicy(member, { mode: 'days', days: 30 })).status).toBe(403)
    expect((await putPolicy(owner, { mode: 'days' })).status).toBe(422)
    expect((await putPolicy(owner, { mode: 'days', days: 0 })).status).toBe(422)
    expect((await putPolicy(owner, { mode: 'days', days: 36_501 })).status).toBe(422)
    expect((await putPolicy(owner, { mode: 'weekly' })).status).toBe(422)
  })

  it('a policy never extends the plan limit, and is ignored after a downgrade', async () => {
    const owner = await setup('free')
    await setOverride(t.deps, owner.workspaceId, 'retention_policies', true)
    const longer = await json<RetentionPolicyView>(await putPolicy(owner, { mode: 'days', days: 1000 }), 200)
    expect(longer.effective).toMatchObject({ retentionDays: 365, source: 'plan' })
    const shorter = await json<RetentionPolicyView>(await putPolicy(owner, { mode: 'days', days: 90 }), 200)
    expect(shorter.effective).toMatchObject({ retentionDays: 90, source: 'policy' })
    await setOverride(t.deps, owner.workspaceId, 'retention_policies', undefined)
    const after = await json<RetentionPolicyView>(await t.request('/api/ee/retention/policy', { headers: owner.headers() }), 200)
    expect(after.effective).toMatchObject({ retentionDays: 365, source: 'plan' })
    expect(after.policy).toMatchObject({ days: 90 }) // kept for when the entitlement returns
  })
})

describe('legal hold', () => {
  it('blocks purge, survives a downgrade, is audited on the envelope and in the org log, and can be released', async () => {
    const owner = await setup()
    await json(await putPolicy(owner, { mode: 'days', days: 30 }), 200)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: owner.workspaceId, userId: owner.userId, finishedAt: daysAgo(60) })

    const hold = await json<LegalHold>(await placeHold(owner, e.envelopeId), 201)
    expect(hold).toMatchObject({ envelopeId: e.envelopeId, reason: 'Matter 2026-117', placedBy: { id: owner.userId }, releasedAt: null })
    expect((await json<ApiError>(await placeHold(owner, e.envelopeId), 409)).error.code).toBe('conflict')

    const r1 = await runRetention(t.deps)
    expect(r1.purged).toEqual([])
    expect(r1.held).toEqual([e.envelopeId])
    expect(await envelopeRetention(owner, e.envelopeId)).toMatchObject({ state: 'held', legalHold: { id: hold.id, reason: 'Matter 2026-117' } })
    for (const key of e.keys) expect(await t.deps.storage.get(key)).toBeInstanceOf(Uint8Array)

    const list = await json<{ items: LegalHoldListItem[] }>(await t.request('/api/ee/retention/holds', { headers: owner.headers() }), 200)
    expect(list.items).toMatchObject([{ id: hold.id, envelopeTitle: 'Seeded agreement' }])

    // Downgrade: the hold still applies (and can still be released), new holds are locked.
    await setSubscription(t.deps, owner.workspaceId, { plan: 'free', provider: 'manual' })
    t.clock.advance(400 * DAY - 60 * DAY)
    const fresh = await seedUser(t.deps, { workspaceId: owner.workspaceId, role: 'admin' }) // sessions expire; sign in again
    expect((await runRetention(t.deps)).held).toEqual([e.envelopeId])
    const other = await seedFinishedEnvelope(t.deps, { workspaceId: owner.workspaceId, userId: owner.userId, finishedAt: daysAgo(1) })
    expect((await json<ApiError>(await placeHold(fresh, other.envelopeId), 402)).error.code).toBe('feature_locked')

    const released = await json<LegalHold>(await releaseHold(fresh, e.envelopeId, { reason: 'Matter closed' }), 200)
    expect(released).toMatchObject({ id: hold.id, releaseReason: 'Matter closed', releasedBy: { id: fresh.userId } })
    expect((await releaseHold(fresh, e.envelopeId)).status).toBe(404)
    expect((await runRetention(t.deps)).purged.map((p) => p.envelopeId)).toEqual([e.envelopeId])

    // Envelope chain: placed, released, purged; still valid.
    const trail = await json<AuditTrail>(await t.request(`/api/envelopes/${e.envelopeId}/audit`, { headers: fresh.headers() }), 200)
    expect(trail.chain.valid).toBe(true)
    expect(trail.events.map((ev) => ev.type)).toEqual(['envelope.legal_hold_placed', 'envelope.legal_hold_released', 'envelope.files_purged'])
    expect(trail.events[0]!.data).toMatchObject({ holdId: hold.id, reason: 'Matter 2026-117' })

    // Org log (stored while the workspace held org_audit_log): applied recorded on Enterprise.
    const types = (await orgEvents(owner.workspaceId)).map((ev) => ev.type)
    expect(types).toContain('legal_hold.applied')

    // History stays; a purged envelope cannot be held.
    const history = await json<{ items: LegalHold[] }>(await t.request(`/api/ee/retention/envelopes/${e.envelopeId}/holds`, { headers: fresh.headers() }), 200)
    expect(history.items).toHaveLength(1)
    await setSubscription(t.deps, owner.workspaceId, { plan: 'enterprise', provider: 'manual' })
    expect((await json<ApiError>(await placeHold(fresh, e.envelopeId), 409)).error.code).toBe('invalid_state')
  })

  it('purge winning the race between the route check and the hold transaction yields 409, not a hold (task #216)', async () => {
    const owner = await setup()
    await json(await putPolicy(owner, { mode: 'days', days: 30 }), 200)
    const e = await seedFinishedEnvelope(t.deps, { workspaceId: owner.workspaceId, userId: owner.userId, finishedAt: daysAgo(60) })
    // The route loaded the envelope (unpurged) and then the purge job committed before the hold transaction ran.
    const env = { id: e.envelopeId, workspaceId: owner.workspaceId, title: 'Seeded agreement' }
    expect((await runRetention(t.deps)).purged.map((p) => p.envelopeId)).toEqual([e.envelopeId])
    const actor = { userId: owner.userId, label: 'Olive Owner', envelope: { type: 'user', id: owner.userId, label: 'Olive Owner' }, org: { type: 'user', id: owner.userId, label: 'Olive Owner' } }
    const meta = { ip: null, userAgent: null }
    const err = await placeHoldDirect(t.deps, env, actor as never, meta as never, 'Matter 2026-200').catch((x: unknown) => x)
    expect(err).toMatchObject({ code: 'invalid_state' })
    const history = await json<{ items: LegalHold[] }>(await t.request(`/api/ee/retention/envelopes/${e.envelopeId}/holds`, { headers: owner.headers() }), 200)
    expect(history.items).toEqual([])
    expect((await orgEvents(owner.workspaceId)).map((ev) => ev.type)).not.toContain('legal_hold.applied')
    // Same through the API.
    expect((await json<ApiError>(await placeHold(owner, e.envelopeId), 409)).error.code).toBe('invalid_state')
  })

  it('blocks deleting a draft; only owners/admins of the envelope workspace; foreign envelopes are 404', async () => {
    const owner = await setup()
    const member = await seedUser(t.deps, { workspaceId: owner.workspaceId, role: 'member' })
    const stranger = await seedUser(t.deps)
    await setSubscription(t.deps, stranger.workspaceId, { plan: 'enterprise', provider: 'manual' })
    const draft = await json<{ id: string }>(
      await t.request('/api/envelopes', { method: 'POST', headers: owner.headers(JSON_HEADERS), body: JSON.stringify({ title: 'Draft under hold' }) }),
      201,
    )
    expect((await placeHold(member, draft.id)).status).toBe(403)
    expect((await placeHold(stranger, draft.id)).status).toBe(404)
    expect((await t.request(`/api/ee/retention/holds`, { headers: member.headers() })).status).toBe(403)
    expect((await placeHold(owner, draft.id, '   ')).status).toBe(422)
    await json(await placeHold(owner, draft.id), 201)

    const del = await json<ApiError>(await t.request(`/api/envelopes/${draft.id}`, { method: 'DELETE', headers: owner.headers() }), 409)
    expect(del.error.code).toBe('legal_hold')
    await json(await releaseHold(owner, draft.id), 200)
    expect((await t.request(`/api/envelopes/${draft.id}`, { method: 'DELETE', headers: owner.headers() })).status).toBe(204)
  })
})
