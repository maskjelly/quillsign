import { GENESIS_HASH, newId, type AnalyticsPendingResponse, type AnalyticsReport, type AuditEventType, type EnvelopeStatus } from '@quillsign/core'
import { auditEvents, envelopes, recipients, setSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { createTtlCache } from './cache'
import { durationStats, percentile } from './stats'
import { localDateOf, startOfLocalDay, weekStart } from './time'

const H = 3_600_000
const D = 24 * H

let t: TestApp
afterEach(() => t?.close())

async function setup(plan: 'free' | 'pro' | 'team' = 'team') {
  t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
  const owner = await seedUser(t.deps, { name: 'Olivia Owner', email: 'olivia@example.com' })
  await setSubscription(t.deps, owner.workspaceId, { plan, seats: 2, provider: 'manual' })
  return owner
}

interface SeedEnvelope {
  by: SeededUser
  status: EnvelopeStatus
  sentAt?: string
  completedAt?: string
  declinedAt?: string
  voidedAt?: string
  expiredAt?: string
  viewedAfterMs?: number
  templateId?: string
  templateTitle?: string
  title?: string
}

/** Inserts an envelope plus the audit events analytics reads (envelope.created, recipient.viewed). */
async function seedEnvelope(e: SeedEnvelope): Promise<string> {
  const id = newId('env')
  const sentAt = e.sentAt ? new Date(e.sentAt) : null
  const at = (s?: string) => (s ? new Date(s) : null)
  await t.deps.db.insert(envelopes).values({
    id,
    workspaceId: e.by.workspaceId,
    createdBy: e.by.userId,
    title: e.title ?? `Envelope ${id.slice(-4)}`,
    status: e.status,
    sentAt,
    completedAt: at(e.completedAt),
    declinedAt: at(e.declinedAt),
    voidedAt: at(e.voidedAt),
    expiredAt: at(e.expiredAt),
    expiresAt: sentAt ? new Date(sentAt.getTime() + 30 * D) : null,
    createdAt: sentAt ?? t.deps.clock(),
    updatedAt: sentAt ?? t.deps.clock(),
  })
  const created = sentAt ?? t.deps.clock()
  const events: [AuditEventType, Date, Record<string, unknown>][] = [
    ['envelope.created', new Date(created.getTime() - 60_000), e.templateId ? { templateId: e.templateId, templateTitle: e.templateTitle } : {}],
  ]
  if (sentAt && e.viewedAfterMs !== undefined) {
    events.push(['recipient.viewed', new Date(sentAt.getTime() + e.viewedAfterMs), {}])
    events.push(['recipient.viewed', new Date(sentAt.getTime() + e.viewedAfterMs + 5 * H), {}]) // later views don't count
  }
  await t.deps.db.insert(auditEvents).values(
    events.map(([type, createdAt, data], i) => ({
      id: newId('evt'),
      envelopeId: id,
      seq: i + 1,
      type,
      actorType: 'system' as const,
      actorLabel: 'test',
      data,
      createdAt,
      prevHash: GENESIS_HASH,
      hash: GENESIS_HASH,
    })),
  )
  return id
}

async function getReport(u: SeededUser, query: string) {
  const res = await t.request(`/api/ee/analytics/report?${query}`, { headers: u.headers() })
  return { status: res.status, body: (await res.json()) as AnalyticsReport, res }
}

describe('time helpers', () => {
  it('finds local midnight across DST changes', () => {
    expect(new Date(startOfLocalDay('2026-03-08', 'America/New_York')).toISOString()).toBe('2026-03-08T05:00:00.000Z')
    expect(new Date(startOfLocalDay('2026-03-09', 'America/New_York')).toISOString()).toBe('2026-03-09T04:00:00.000Z')
    expect(new Date(startOfLocalDay('2026-10-25', 'Europe/Berlin')).toISOString()).toBe('2026-10-24T22:00:00.000Z')
    expect(new Date(startOfLocalDay('2026-10-26', 'Europe/Berlin')).toISOString()).toBe('2026-10-25T23:00:00.000Z')
    expect(new Date(startOfLocalDay('2026-12-01', 'Asia/Kolkata')).toISOString()).toBe('2026-11-30T18:30:00.000Z')
    expect(localDateOf(Date.parse('2026-12-02T04:30:00Z'), 'America/New_York')).toBe('2026-12-01')
    expect(weekStart('2026-12-01')).toBe('2026-11-30')
    expect(weekStart('2026-12-06')).toBe('2026-11-30')
    expect(weekStart('2026-12-07')).toBe('2026-12-07')
  })

  it('computes nearest-rank percentiles', () => {
    expect(percentile([], 50)).toBeNull()
    expect(percentile([5], 90)).toBe(5)
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5)
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9)
    expect(durationStats([30, 10, 20])).toEqual({ count: 3, medianMs: 20, p90Ms: 30, averageMs: 20 })
  })

  it('caches for the TTL and does not keep failures', async () => {
    let now = 0
    let calls = 0
    const cache = createTtlCache<number>({ ttlMs: 1000, max: 2, now: () => now })
    const compute = async () => ++calls
    expect(await cache.get('a', compute)).toBe(1)
    expect(await cache.get('a', compute)).toBe(1)
    now = 1000
    expect(await cache.get('a', compute)).toBe(2)
    await expect(cache.get('b', () => Promise.reject(new Error('x')))).rejects.toThrow('x')
    expect(await cache.get('b', compute)).toBe(3)
  })
})

describe('analytics access', () => {
  it('is locked below Team (402 feature_locked)', async () => {
    const u = await setup('pro')
    const res = await t.request('/api/ee/analytics/report', { headers: u.headers() })
    expect(res.status).toBe(402)
    expect(await res.json()).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'analytics', plan: 'pro', requiredPlan: 'team' } } })
    expect((await t.request('/api/ee/analytics/pending', { headers: u.headers() })).status).toBe(402)
  })

  it('needs a signed-in owner or admin', async () => {
    const owner = await setup()
    expect((await t.request('/api/ee/analytics/report')).status).toBe(401)
    const member = await seedUser(t.deps, { workspaceId: owner.workspaceId, role: 'member' })
    const res = await t.request('/api/ee/analytics/report', { headers: member.headers() })
    expect(res.status).toBe(403)
    const admin = await seedUser(t.deps, { workspaceId: owner.workspaceId, role: 'admin' })
    expect((await t.request('/api/ee/analytics/report', { headers: admin.headers() })).status).toBe(200)
  })

  it('validates the query', async () => {
    const u = await setup()
    for (const q of ['tz=Mars/Base', 'from=2026-02-30&to=2026-03-01', 'from=2026-12-10&to=2026-12-01', 'from=2025-01-01&to=2026-12-01', 'interval=month']) {
      const { status, body } = await getReport(u, q)
      expect(status, q).toBe(422)
      expect((body as unknown as { error: { code: string } }).error.code).toBe('validation_failed')
    }
    expect((await t.request('/api/ee/analytics/pending?limit=500', { headers: u.headers() })).status).toBe(422)
  })
})

describe('analytics report', () => {
  async function seedWorkspace() {
    const owner = await setup()
    const ben = await seedUser(t.deps, { workspaceId: owner.workspaceId, role: 'member', name: 'Ben Sender', email: 'ben@example.com' })
    const nda = { templateId: 'tpl_nda', templateTitle: 'Mutual NDA' }
    // Range: 2026-12-01..2026-12-07 in America/New_York (UTC-5).
    await seedEnvelope({ by: owner, status: 'completed', sentAt: '2026-12-01T15:00:00Z', completedAt: '2026-12-02T15:00:00Z', viewedAfterMs: H, ...nda })
    // 23:30 local on Dec 1, although Dec 2 in UTC.
    await seedEnvelope({ by: owner, status: 'completed', sentAt: '2026-12-02T04:30:00Z', completedAt: '2026-12-02T16:30:00Z', viewedAfterMs: 2 * H })
    await seedEnvelope({ by: ben, status: 'declined', sentAt: '2026-12-03T12:00:00Z', declinedAt: '2026-12-04T12:00:00Z', ...nda })
    await seedEnvelope({ by: ben, status: 'sent', sentAt: '2026-12-04T12:00:00Z', viewedAfterMs: 30 * 60_000 })
    // Sent before the range, completed inside it: counts as a completion, not in the cohort.
    await seedEnvelope({ by: owner, status: 'completed', sentAt: '2026-11-01T12:00:00Z', completedAt: '2026-12-05T12:00:00Z' })
    await seedEnvelope({ by: owner, status: 'voided', sentAt: '2026-12-05T12:00:00Z', voidedAt: '2026-12-06T12:00:00Z' })
    // 22:00 local on Dec 7 (in range) and 01:00 local on Dec 8 (out of range).
    await seedEnvelope({ by: ben, status: 'sent', sentAt: '2026-12-08T03:00:00Z' })
    await seedEnvelope({ by: ben, status: 'sent', sentAt: '2026-12-08T06:00:00Z' })
    // Noise: a draft, an old expired envelope, another workspace.
    await seedEnvelope({ by: owner, status: 'draft' })
    await seedEnvelope({ by: owner, status: 'expired', sentAt: '2025-10-01T12:00:00Z', expiredAt: '2025-10-31T12:00:00Z' })
    const stranger = await seedUser(t.deps)
    await seedEnvelope({ by: stranger, status: 'completed', sentAt: '2026-12-02T12:00:00Z', completedAt: '2026-12-02T13:00:00Z' })
    return { owner, ben }
  }

  it('reports volume, rates, timings and breakdowns in the requested time zone', async () => {
    const { owner, ben } = await seedWorkspace()
    const { status, body: r, res } = await getReport(owner, 'from=2026-12-01&to=2026-12-07&tz=America/New_York')
    expect(status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, max-age=60')

    expect(r.range).toEqual({
      from: '2026-12-01',
      to: '2026-12-07',
      tz: 'America/New_York',
      interval: 'day',
      startsAt: '2026-12-01T05:00:00.000Z',
      endsAt: '2026-12-08T05:00:00.000Z',
    })
    expect(r.totals).toEqual({ sent: 6, completed: 3, declined: 1, voided: 1, expired: 0 })
    expect(r.series.map((b) => [b.start, b.sent, b.completed, b.declined, b.voided])).toEqual([
      ['2026-12-01', 2, 0, 0, 0],
      ['2026-12-02', 0, 2, 0, 0],
      ['2026-12-03', 1, 0, 0, 0],
      ['2026-12-04', 1, 0, 1, 0],
      ['2026-12-05', 1, 1, 0, 0],
      ['2026-12-06', 0, 0, 0, 1],
      ['2026-12-07', 1, 0, 0, 0],
    ])
    expect(r.cohort).toEqual({ sent: 6, completed: 2, declined: 1, voided: 1, expired: 0, pending: 2, completionRate: 0.3333 })
    const fiveWeeksish = Date.parse('2026-12-05T12:00:00Z') - Date.parse('2026-11-01T12:00:00Z')
    expect(r.timeToComplete).toEqual({ count: 3, medianMs: 24 * H, p90Ms: fiveWeeksish, averageMs: Math.round((12 * H + 24 * H + fiveWeeksish) / 3) })
    expect(r.timeToFirstView).toMatchObject({ count: 3, medianMs: H, p90Ms: 2 * H })

    expect(r.senders.map((s) => [s.sender.email, s.cohort.sent, s.cohort.completed, s.cohort.pending, s.timeToComplete.count])).toEqual([
      ['olivia@example.com', 3, 2, 0, 3],
      ['ben@example.com', 3, 0, 2, 0],
    ])
    expect(r.senders[1]!.sender).toEqual({ id: ben.userId, name: 'Ben Sender', email: 'ben@example.com' })
    expect(r.templates.map((x) => [x.template, x.cohort.sent, x.cohort.completed, x.cohort.declined, x.timeToComplete.count])).toEqual([
      [null, 4, 1, 0, 2],
      [{ id: 'tpl_nda', title: 'Mutual NDA' }, 2, 1, 1, 1],
    ])
  })

  it('buckets by ISO week and defaults to the last 30 days in UTC', async () => {
    const { owner } = await seedWorkspace()
    const weekly = (await getReport(owner, 'from=2026-12-01&to=2026-12-07&tz=America/New_York&interval=week')).body
    expect(weekly.series.map((b) => [b.start, b.sent, b.completed])).toEqual([
      ['2026-11-30', 5, 3],
      ['2026-12-07', 1, 0],
    ])
    const def = (await getReport(owner, '')).body
    expect(def.range).toMatchObject({ from: '2026-11-25', to: '2026-12-24', tz: 'UTC', interval: 'day' })
    expect(def.series).toHaveLength(30)
    expect(def.totals.sent).toBe(7)
    const long = (await getReport(owner, 'from=2026-01-01&to=2026-12-24')).body
    expect(long.range.interval).toBe('week')
  })

  it('serves cached numbers for a minute', async () => {
    const { owner } = await seedWorkspace()
    const q = 'from=2026-12-01&to=2026-12-07&tz=America/New_York'
    const first = (await getReport(owner, q)).body
    await seedEnvelope({ by: owner, status: 'sent', sentAt: '2026-12-03T15:00:00Z' })
    expect((await getReport(owner, q)).body).toEqual(first)
    t.clock.advance(61_000)
    expect((await getReport(owner, q)).body.totals.sent).toBe(first.totals.sent + 1)
  })

  it('returns empty numbers for a quiet workspace', async () => {
    const owner = await setup()
    const r = (await getReport(owner, 'from=2026-12-01&to=2026-12-03')).body
    expect(r.totals).toEqual({ sent: 0, completed: 0, declined: 0, voided: 0, expired: 0 })
    expect(r.cohort.completionRate).toBeNull()
    expect(r.timeToComplete).toEqual({ count: 0, medianMs: null, p90Ms: null, averageMs: null })
    expect(r.senders).toEqual([])
    expect(r.templates).toEqual([])
  })
})

describe('slowest pending envelopes', () => {
  it('lists envelopes still out for signature, oldest first, with who they wait on', async () => {
    const owner = await setup()
    const older = await seedEnvelope({ by: owner, status: 'sent', sentAt: '2026-12-01T10:00:00Z', title: 'Lease renewal' })
    await seedEnvelope({ by: owner, status: 'sent', sentAt: '2026-12-20T10:00:00Z', title: 'Offer letter' })
    await seedEnvelope({ by: owner, status: 'completed', sentAt: '2026-11-01T10:00:00Z', completedAt: '2026-11-02T10:00:00Z' })
    const now = t.deps.clock()
    const rcp = (name: string, role: 'signer' | 'cc', routingOrder: number, status: 'pending' | 'sent' | 'viewed' | 'signed', viewedAt?: string) => ({
      id: newId('rcp'),
      envelopeId: older,
      name,
      email: `${name.toLowerCase()}@example.com`,
      role,
      routingOrder,
      position: routingOrder,
      colorIndex: routingOrder - 1,
      status,
      viewedAt: viewedAt ? new Date(viewedAt) : null,
      createdAt: now,
      updatedAt: now,
    })
    await t.deps.db.insert(recipients).values([
      rcp('Ada', 'signer', 1, 'signed', '2026-12-01T11:00:00Z'),
      rcp('Grace', 'signer', 2, 'viewed', '2026-12-03T09:00:00Z'),
      rcp('Linus', 'signer', 3, 'pending'),
      rcp('Carl', 'cc', 1, 'pending'),
    ])

    const res = await t.request('/api/ee/analytics/pending?limit=5', { headers: owner.headers() })
    expect(res.status).toBe(200)
    const body = (await res.json()) as AnalyticsPendingResponse
    expect(body.items.map((i) => i.title)).toEqual(['Lease renewal', 'Offer letter'])
    expect(body.items[0]).toEqual({
      id: older,
      title: 'Lease renewal',
      sender: { id: owner.userId, name: 'Olivia Owner', email: 'olivia@example.com' },
      sentAt: '2026-12-01T10:00:00.000Z',
      expiresAt: '2026-12-31T10:00:00.000Z',
      ageMs: Date.parse('2026-12-24T10:00:00Z') - Date.parse('2026-12-01T10:00:00Z'),
      signersSigned: 1,
      signersTotal: 3,
      lastViewedAt: '2026-12-03T09:00:00.000Z',
      waitingOn: [{ name: 'Grace', email: 'grace@example.com', status: 'viewed' }],
    })
    const one = (await (await t.request('/api/ee/analytics/pending?limit=1', { headers: owner.headers() })).json()) as AnalyticsPendingResponse
    expect(one.items).toHaveLength(1)
  })
})
