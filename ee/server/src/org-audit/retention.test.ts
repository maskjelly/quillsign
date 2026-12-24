import { canonicalJson, sha256Hex, type OrgAuditChainStatus, type OrgAuditEvent, type OrgAuditRetention } from '@quillsign/core'
import { recordOrgEvent, setSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, runRetention, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { orgAuditDefaultDays } from './retention'
import { orgAuditAnchors, orgAuditEvents } from './schema'

// Audit log retention (task #189): setting API, purge with the retention job, chain still verifies, exports.

const json = { 'content-type': 'application/json' }
const DAY = 24 * 60 * 60 * 1000
let t: TestApp
afterEach(() => t?.close())

/** A signed-in owner of the workspace now (sessions expire after 30 idle days, and the tests jump years). */
const fresh = (ws: string) => seedUser(t.deps, { role: 'owner', workspaceId: ws })

async function setup(mode: 'cloud' | 'selfhost' = 'cloud', env: Record<string, string> = {}) {
  t = await createTestApp({ mode }, { plugins: [createEePlugin({ env, orgAudit: { autoDeliver: false } })] })
  const owner = await seedUser(t.deps, { name: 'Ada Owner', email: 'ada@example.com' })
  await setSubscription(t.deps, owner.workspaceId, { plan: 'enterprise', provider: 'manual' })
  return owner
}

const record = (ws: string, n: number) =>
  Promise.all(
    Array.from({ length: n }, (_, i) =>
      recordOrgEvent(t.deps, { workspaceId: ws, type: 'workspace.settings_updated', actor: { type: 'system', label: 'test' }, data: { i } }),
    ),
  )

const get = async <T>(u: SeededUser, path: string) => {
  const res = await t.request(path, { headers: u.headers() })
  expect(res.status).toBe(200)
  return (await res.json()) as T
}
const verify = (u: SeededUser) => get<OrgAuditChainStatus>(u, '/api/ee/audit-log/verify')
const putRetention = (u: SeededUser, body: unknown, headers?: Record<string, string>) =>
  t.request('/api/ee/audit-log/retention', { method: 'PUT', headers: headers ?? u.headers(json), body: JSON.stringify(body) })

/** Re-verify an exported JSONL log the way an auditor would: from the first event's prevHash (the anchor). */
async function verifyExport(workspaceId: string, events: OrgAuditEvent[]): Promise<boolean> {
  let prev = events[0]!.prevHash
  for (const e of events) {
    const payload = {
      workspaceId, seq: e.seq, type: e.type, outcome: e.outcome, actor: e.actor, target: e.target, data: e.data,
      ip: e.ip, userAgent: e.userAgent, occurredAt: e.occurredAt,
    }
    if (e.prevHash !== prev || (await sha256Hex(`${prev}\n${canonicalJson(payload)}`)) !== e.hash) return false
    prev = e.hash
  }
  return true
}

describe('org audit retention: settings', () => {
  it('defaults to 365 days on cloud and forever on self-host, overridable by env', async () => {
    const owner = await setup('cloud')
    expect(await get<OrgAuditRetention>(owner, '/api/ee/audit-log/retention')).toMatchObject({
      mode: 'default', retentionDays: 365, defaultDays: 365, minDays: 90, updatedBy: null, trimmedBefore: null, trimmedThroughSeq: 0,
    })
    const log = t.deps.log
    expect(orgAuditDefaultDays({ config: { ...t.deps.config, mode: 'selfhost' }, log }, {})).toBeNull()
    expect(orgAuditDefaultDays({ config: t.deps.config, log }, { ORG_AUDIT_RETENTION_DAYS: '730' })).toBe(730)
    expect(orgAuditDefaultDays({ config: t.deps.config, log }, { ORG_AUDIT_RETENTION_DAYS: '7' })).toBe(90)
    expect(orgAuditDefaultDays({ config: t.deps.config, log }, { ORG_AUDIT_RETENTION_DAYS: 'forever' })).toBeNull()
  })

  it('owners change it with a session; validated, audited, API keys and members refused', async () => {
    const owner = await setup()
    expect((await putRetention(owner, { mode: 'days', days: 30 })).status).toBe(422)
    expect((await putRetention(owner, { mode: 'days' })).status).toBe(422)
    expect((await putRetention(owner, { mode: 'forever', days: 200 })).status).toBe(422)

    const member = await seedUser(t.deps, { role: 'member', workspaceId: owner.workspaceId })
    expect((await putRetention(member, { mode: 'forever' })).status).toBe(403)
    const key = (await (await t.request('/api/api-keys', { method: 'POST', headers: owner.headers(json), body: JSON.stringify({ name: 'CI' }) })).json()) as { secret: string }
    const bearer = { authorization: `Bearer ${key.secret}`, ...json }
    expect((await t.request('/api/ee/audit-log/retention', { headers: bearer })).status).toBe(200)
    expect((await putRetention(owner, { mode: 'forever' }, bearer)).status).toBe(403)

    const res = await putRetention(owner, { mode: 'days', days: 180 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ mode: 'days', retentionDays: 180, updatedBy: { id: owner.userId, label: 'Ada Owner <ada@example.com>' } })
    const [event] = (await get<{ items: OrgAuditEvent[] }>(owner, '/api/ee/audit-log?type=audit_log.retention_updated')).items
    expect(event?.data).toEqual({ from: { mode: 'default', retentionDays: 365 }, to: { mode: 'days', retentionDays: 180 } })
  })
})

describe('org audit retention: purge', () => {
  it('purges old events with the retention job and the remaining chain still verifies', async () => {
    let owner = await setup()
    const ws = owner.workspaceId
    await record(ws, 5) // seq 1-5: will expire
    t.clock.advance(300 * DAY)
    await record(ws, 3) // seq 6-8: kept
    t.clock.advance(100 * DAY) // first batch is 400 days old, second 100
    owner = await fresh(ws)

    const dry = await runRetention(t.deps, { dryRun: true })
    expect(dry.orgAuditTrimmed).toEqual([{ workspaceId: ws, events: 5, throughSeq: 5, trimmedBefore: new Date(t.clock().getTime() - 365 * DAY).toISOString() }])
    expect((await t.deps.db.select().from(orgAuditEvents).where(eq(orgAuditEvents.workspaceId, ws))).length).toBe(8)

    const report = await runRetention(t.deps)
    expect(report.orgAuditTrimmed).toEqual(dry.orgAuditTrimmed)
    const remaining = await t.deps.db.select().from(orgAuditEvents).where(eq(orgAuditEvents.workspaceId, ws))
    expect(remaining.map((r) => r.seq).sort((a, b) => a - b)).toEqual([6, 7, 8, 9])
    const purgeEvent = remaining.find((r) => r.seq === 9)!
    const [anchor] = await t.deps.db.select().from(orgAuditAnchors).where(eq(orgAuditAnchors.workspaceId, ws))
    expect(purgeEvent).toMatchObject({ type: 'audit_log.purged', actorType: 'system', data: { throughSeq: 5, throughHash: anchor!.hash, events: 5, retentionDays: 365 } })
    expect(remaining.find((r) => r.seq === 6)!.prevHash).toBe(anchor!.hash)

    const status = await verify(owner)
    expect(status).toEqual({ valid: true, brokenAtSeq: null, headHash: purgeEvent.hash, count: 4, trimmedBefore: dry.orgAuditTrimmed![0]!.trimmedBefore, trimmedThroughSeq: 5 })
    expect(await get<OrgAuditRetention>(owner, '/api/ee/audit-log/retention')).toMatchObject({ trimmedBefore: status.trimmedBefore, trimmedThroughSeq: 5 })

    // Same day again: nothing to do (at most one trim a day), chain untouched.
    expect((await runRetention(t.deps)).orgAuditTrimmed).toEqual([])
    expect((await verify(owner)).count).toBe(4)
  })

  it('exports after a purge start at the anchor and verify independently', async () => {
    let owner = await setup()
    await record(owner.workspaceId, 4)
    t.clock.advance(400 * DAY)
    owner = await fresh(owner.workspaceId)
    await record(owner.workspaceId, 2)
    await runRetention(t.deps)

    const res = await t.request('/api/ee/audit-log/export?format=jsonl', { headers: owner.headers() })
    expect(res.status).toBe(200)
    const events = (await res.text()).trim().split('\n').map((l) => JSON.parse(l) as OrgAuditEvent)
    expect(events.map((e) => e.seq)).toEqual([5, 6, 7, 8]) // 2 kept, audit_log.purged, audit_log.exported
    const [anchor] = await t.deps.db.select().from(orgAuditAnchors)
    expect(events[0]!.prevHash).toBe(anchor!.hash)
    expect(await verifyExport(owner.workspaceId, events)).toBe(true)

    const csv = await (await t.request('/api/ee/audit-log/export?format=csv', { headers: owner.headers() })).text()
    expect(csv.trim().split('\r\n')).toHaveLength(1 + 5) // header + the 5 events above + the second export
  })

  it('detects tampering around the anchor', async () => {
    let owner = await setup()
    const ws = owner.workspaceId
    await record(ws, 3)
    t.clock.advance(400 * DAY)
    owner = await fresh(ws)
    await record(ws, 3)
    await runRetention(t.deps)
    expect((await verify(owner)).valid).toBe(true)

    // Silently drop the oldest retained event and move the anchor past it: the purge event no longer matches.
    const [first] = await t.deps.db.select().from(orgAuditEvents).where(and(eq(orgAuditEvents.workspaceId, ws), eq(orgAuditEvents.seq, 4)))
    await t.deps.db.delete(orgAuditEvents).where(eq(orgAuditEvents.id, first!.id))
    await t.deps.db.update(orgAuditAnchors).set({ throughSeq: 4, hash: first!.hash }).where(eq(orgAuditAnchors.workspaceId, ws))
    expect(await verify(owner)).toMatchObject({ valid: false, brokenAtSeq: 5, trimmedThroughSeq: 4 })
  })

  it('keeps everything with mode forever, and never purges a chain that does not verify', async () => {
    let owner = await setup()
    const ws = owner.workspaceId
    expect((await putRetention(owner, { mode: 'forever' })).status).toBe(200)
    await record(ws, 3)
    t.clock.advance(5000 * DAY)
    owner = await fresh(ws)
    expect((await runRetention(t.deps)).orgAuditTrimmed).toEqual([])

    expect((await putRetention(owner, { mode: 'days', days: 90 })).status).toBe(200)
    await t.deps.db.update(orgAuditEvents).set({ data: { forged: true } }).where(and(eq(orgAuditEvents.workspaceId, ws), eq(orgAuditEvents.seq, 2)))
    expect((await runRetention(t.deps)).orgAuditTrimmed).toEqual([])
    expect((await t.deps.db.select().from(orgAuditEvents).where(eq(orgAuditEvents.workspaceId, ws))).length).toBe(5) // 3 + 2 retention_updated
    expect(await verify(owner)).toMatchObject({ valid: false, brokenAtSeq: 2, trimmedBefore: null })
  })
})
