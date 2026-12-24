import { createHmac } from 'node:crypto'
import { createServer, connect as netConnect, type Server } from 'node:net'
import type { OrgAuditEvent, OrgAuditList, OrgAuditSink, OrgAuditSinkWithSecret } from '@quillsign/core'
import { isSealed, recordOrgEvent, setSubscription, type WebhookRequest, type WebhookResponse } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { orgAuditDispatcherFor } from './index'
import { csvCell } from './query'
import { orgAuditEvents, orgAuditHeads, orgAuditSinks } from './schema'
import { migrateSinkSecrets } from './sinks/secrets'
import { sanitizeData } from './service'
import { syslogFrame, syslogMessage, type SiemEvent, type SyslogConnect } from './sinks/deliver'
import { backoffMs } from './sinks/dispatcher'

const json = { 'content-type': 'application/json' }
let t: TestApp
afterEach(() => t?.close())

interface Captured { req: WebhookRequest }
let responder: (req: WebhookRequest) => Promise<WebhookResponse> = async () => ({ status: 200, body: 'ok' })
let sent: Captured[] = []
let syslogConnect: SyslogConnect | undefined

async function setup(plan: 'enterprise' | 'team' = 'enterprise') {
  sent = []
  responder = async () => ({ status: 200, body: 'ok' })
  t = await createTestApp(
    { mode: 'cloud' },
    {
      plugins: [
        createEePlugin({
          env: {},
          orgAudit: {
            httpTransport: async (req) => {
              sent.push({ req })
              return responder(req)
            },
            syslogConnect: (o) => syslogConnect!(o),
            resolver: async () => [{ address: '93.184.216.34', family: 4 }],
          },
        }),
      ],
    },
  )
  const owner = await seedUser(t.deps, { name: 'Ada Owner', email: 'ada@example.com' })
  await setSubscription(t.deps, owner.workspaceId, { plan, provider: 'manual' })
  return owner
}

const list = async (u: SeededUser, qs = '') => {
  const res = await t.request(`/api/ee/audit-log${qs}`, { headers: u.headers() })
  expect(res.status).toBe(200)
  return (await res.json()) as OrgAuditList
}

async function signup(email: string, password = 'correct horse battery') {
  const res = await t.request('/api/auth/signup', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Grace', email, password }) })
  expect(res.status).toBe(201)
  return (await res.json()) as { user: { id: string }; activeWorkspaceId: string; csrfToken: string }
}

const createKey = (u: SeededUser, name = 'CI') =>
  t.request('/api/api-keys', { method: 'POST', headers: u.headers(json), body: JSON.stringify({ name }) })

const createSink = (u: SeededUser, body: Record<string, unknown>) =>
  t.request('/api/ee/audit-log/sinks', { method: 'POST', headers: u.headers(json), body: JSON.stringify(body) })

describe('org audit log: gating and recording', () => {
  it('is locked without org_audit_log and records nothing for such workspaces', async () => {
    const owner = await setup('team')
    expect((await createKey(owner)).status).toBe(201)
    const res = await t.request('/api/ee/audit-log', { headers: owner.headers() })
    expect(res.status).toBe(402)
    expect(await res.json()).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'org_audit_log' } } })
    expect(await t.deps.db.select().from(orgAuditEvents)).toEqual([])
  })

  it('records API key create/revoke with actor, target, ip and user agent', async () => {
    const owner = await setup()
    const created = (await (await createKey(owner, 'Deploy bot')).json()) as { apiKey: { id: string; prefix: string } }
    const del = await t.request(`/api/api-keys/${created.apiKey.id}`, { method: 'DELETE', headers: owner.headers({ 'user-agent': 'TestAgent/1' }) })
    expect(del.status).toBe(204)

    const { items } = await list(owner)
    expect(items.map((e) => e.type)).toEqual(['api_key.revoked', 'api_key.created'])
    const [revoked, made] = items as [OrgAuditEvent, OrgAuditEvent]
    expect(made).toMatchObject({
      seq: 1,
      outcome: 'success',
      actor: { type: 'user', userId: owner.userId, apiKeyId: null, label: 'Ada Owner <ada@example.com>' },
      target: { type: 'api_key', id: created.apiKey.id, label: 'Deploy bot' },
      data: { prefix: created.apiKey.prefix },
    })
    expect(revoked).toMatchObject({ seq: 2, userAgent: 'TestAgent/1', prevHash: made.hash })
  })

  it('records logins and failed logins in every entitled workspace of the user, never the password', async () => {
    await setup()
    const s = await signup('grace@example.com')
    await setSubscription(t.deps, s.activeWorkspaceId, { plan: 'enterprise', provider: 'manual' })
    // Grace is also an admin of a second workspace (team) that is not entitled: nothing lands there.
    const other = await seedUser(t.deps)
    await setSubscription(t.deps, other.workspaceId, { plan: 'team', provider: 'manual' })
    const admin = await seedUser(t.deps, { email: 'grace-admin@example.com', role: 'owner', workspaceId: s.activeWorkspaceId })

    const bad = await t.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ email: 'grace@example.com', password: 'wrong password!' }) })
    expect(bad.status).toBe(401)
    const unknown = await t.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong password!' }) })
    expect(unknown.status).toBe(401)
    const ok = await t.request('/api/auth/login', {
      method: 'POST',
      headers: { ...json, 'user-agent': 'Browser/2' },
      body: JSON.stringify({ email: 'grace@example.com', password: 'correct horse battery' }),
    })
    expect(ok.status).toBe(200)

    const { items } = await list(admin, '?type=auth.*')
    expect(items.map((e) => [e.type, e.outcome])).toEqual([
      ['auth.login', 'success'],
      ['auth.login_failed', 'failure'],
    ])
    expect(items[1]).toMatchObject({ actor: { type: 'anonymous', label: 'grace@example.com' }, target: { type: 'user', id: s.user.id }, data: { reason: 'invalid_credentials' } })
    expect(items[0]).toMatchObject({ actor: { type: 'user', userId: s.user.id }, userAgent: 'Browser/2' })
    expect(JSON.stringify(await t.deps.db.select().from(orgAuditEvents))).not.toContain('wrong password')

    const failures = await list(admin, '?outcome=failure')
    expect(failures.items).toHaveLength(1)
  })

  it('only owners and admins can read the log; API keys can read but not manage sinks', async () => {
    const owner = await setup()
    const member = await seedUser(t.deps, { role: 'member', workspaceId: owner.workspaceId })
    expect((await t.request('/api/ee/audit-log', { headers: member.headers() })).status).toBe(403)

    const { secret } = (await (await createKey(owner)).json()) as { secret: string }
    const bearer = { authorization: `Bearer ${secret}` }
    expect((await t.request('/api/ee/audit-log', { headers: bearer })).status).toBe(200)
    expect((await t.request('/api/ee/audit-log/sinks', { headers: bearer })).status).toBe(403)
  })

  it('paginates newest first with a cursor and filters by actor, target, time and text', async () => {
    const owner = await setup()
    for (let i = 0; i < 5; i++) {
      t.clock.advance(60_000)
      await recordOrgEvent(t.deps, {
        workspaceId: owner.workspaceId,
        type: i % 2 ? 'member.invited' : 'workspace.settings_updated',
        actor: { type: 'system', label: 'Quillsign' },
        target: { type: 'user', id: `usr_${i}`, label: `person${i}@example.com` },
      })
    }
    const p1 = await list(owner, '?limit=2')
    expect(p1.items.map((e) => e.seq)).toEqual([5, 4])
    const p2 = await list(owner, `?limit=2&cursor=${p1.nextCursor}`)
    expect(p2.items.map((e) => e.seq)).toEqual([3, 2])
    const p3 = await list(owner, `?limit=2&cursor=${p2.nextCursor}`)
    expect(p3).toMatchObject({ nextCursor: null })
    expect(p3.items.map((e) => e.seq)).toEqual([1])

    expect((await list(owner, '?type=member.invited')).items.map((e) => e.seq)).toEqual([4, 2])
    expect((await list(owner, '?target=usr_3')).items.map((e) => e.seq)).toEqual([4])
    expect((await list(owner, '?q=PERSON2')).items.map((e) => e.seq)).toEqual([3])
    const from = new Date(Date.parse('2026-12-24T10:03:00.000Z')).toISOString()
    expect((await list(owner, `?from=${from}`)).items.map((e) => e.seq)).toEqual([5, 4, 3])
    expect((await t.request('/api/ee/audit-log?type=DROP TABLE', { headers: owner.headers() })).status).toBe(422)
  })
})

describe('org audit log: integrity and export', () => {
  it('verifies the hash chain and detects edits and truncation', async () => {
    const owner = await setup()
    for (const type of ['plan.changed', 'branding.updated', 'member.removed']) {
      await recordOrgEvent(t.deps, { workspaceId: owner.workspaceId, type, actor: { type: 'system', label: 'Quillsign' } })
    }
    const verify = async () => (await (await t.request('/api/ee/audit-log/verify', { headers: owner.headers() })).json()) as { valid: boolean; brokenAtSeq: number | null; count: number }
    expect(await verify()).toMatchObject({ valid: true, brokenAtSeq: null, count: 3 })

    await t.deps.db.update(orgAuditEvents).set({ actorLabel: 'Someone else' }).where(eq(orgAuditEvents.seq, 2))
    expect(await verify()).toMatchObject({ valid: false, brokenAtSeq: 2 })
    await t.deps.db.update(orgAuditEvents).set({ actorLabel: 'Quillsign' }).where(eq(orgAuditEvents.seq, 2))
    expect(await verify()).toMatchObject({ valid: true })

    await t.deps.db.delete(orgAuditEvents).where(eq(orgAuditEvents.seq, 3))
    expect(await verify()).toMatchObject({ valid: false, brokenAtSeq: 3, count: 2 })
    const [head] = await t.deps.db.select().from(orgAuditHeads)
    expect(head?.seq).toBe(3)
  })

  it('keeps the chain gap-free under concurrent writers', async () => {
    const owner = await setup()
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        recordOrgEvent(t.deps, { workspaceId: owner.workspaceId, type: 'member.invited', actor: { type: 'system', label: `w${i}` } }),
      ),
    )
    const rows = await t.deps.db.select({ seq: orgAuditEvents.seq }).from(orgAuditEvents)
    expect(rows.map((r) => r.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    const v = await (await t.request('/api/ee/audit-log/verify', { headers: owner.headers() })).json()
    expect(v).toMatchObject({ valid: true, count: 20 })
  })

  it('records branding changes', async () => {
    const owner = await setup()
    const put = await t.request('/api/ee/branding', { method: 'PUT', headers: owner.headers(json), body: JSON.stringify({ accentColor: '#1c2f8f' }) })
    expect(put.status).toBe(200)
    expect((await list(owner)).items[0]).toMatchObject({ type: 'branding.updated', data: { accentColor: '#1c2f8f' } })
  })

  it('exports CSV (formula-safe) and JSONL, and logs the export', async () => {
    const owner = await setup()
    await recordOrgEvent(t.deps, {
      workspaceId: owner.workspaceId,
      type: 'workspace.settings_updated',
      actor: { type: 'user', userId: owner.userId, label: '=HYPERLINK("http://evil")' },
      data: { name: 'Acme, "Legal"' },
    })
    const csv = await t.request('/api/ee/audit-log/export?format=csv', { headers: owner.headers() })
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-type')).toContain('text/csv')
    expect(csv.headers.get('content-disposition')).toMatch(/^attachment; filename="quillsign-audit-log-.*\.csv"$/)
    const text = await csv.text()
    const lines = text.trimEnd().split('\r\n')
    expect(lines[0]).toBe('seq,occurred_at,type,outcome,actor_type,actor_label,actor_user_id,actor_api_key_id,target_type,target_id,target_label,ip,user_agent,data,prev_hash,hash')
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil"")"`)
    expect(lines[1]).toContain('"{""name"":""Acme, \\""Legal\\""""}"')
    // The export itself is logged (it is recorded before streaming, so it is included).
    expect(lines).toHaveLength(3)
    expect(lines[2]).toContain('audit_log.exported')

    const jsonl = await t.request('/api/ee/audit-log/export?format=jsonl&type=workspace.settings_updated', { headers: owner.headers() })
    const rows = (await jsonl.text()).trim().split('\n').map((l) => JSON.parse(l) as OrgAuditEvent)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ seq: 1, type: 'workspace.settings_updated', data: { name: 'Acme, "Legal"' } })
  })

  it('scrubs secrets and caps data size', () => {
    expect(sanitizeData({ apiKeyId: 'key_1', password: 'x', nested: { clientSecret: 'y', ok: 1 } })).toEqual({
      apiKeyId: 'key_1',
      password: '[redacted]',
      nested: { clientSecret: '[redacted]', ok: 1 },
    })
    expect(sanitizeData({ blob: Array.from({ length: 50 }, () => 'x'.repeat(2000)) })).toMatchObject({ truncated: true })
    expect(csvCell('-1+1')).toBe("'-1+1")
    expect(csvCell(-1)).toBe('-1')
  })
})

describe('SIEM sinks', () => {
  it('creates an https sink, shows the secret once and streams signed batches in order', async () => {
    const owner = await setup()
    await recordOrgEvent(t.deps, { workspaceId: owner.workspaceId, type: 'plan.changed', actor: { type: 'system', label: 'Quillsign' } })

    const res = await createSink(owner, {
      name: 'Splunk',
      kind: 'https',
      url: 'https://siem.example.com/collect',
      authHeaderName: 'Authorization',
      authHeaderValue: 'Splunk abc123',
      startFrom: 'beginning',
    })
    expect(res.status).toBe(201)
    const { sink, secret } = (await res.json()) as OrgAuditSinkWithSecret
    expect(secret).toMatch(/^qsaudit_[A-Za-z0-9_-]{43}$/)
    expect(sink).toMatchObject({ kind: 'https', format: 'json', hasAuthHeaderValue: true, cursorSeq: 0, pendingCount: 2, secretPrefix: secret!.slice(0, 12) })
    const listed = JSON.stringify(await (await t.request('/api/ee/audit-log/sinks', { headers: owner.headers() })).json())
    expect(listed).not.toContain(secret!)
    expect(listed).not.toContain('abc123')
    // Task #188: signing secret and auth header value are sealed at rest and the ciphertext is never returned.
    const [stored] = await t.deps.db.select().from(orgAuditSinks).where(eq(orgAuditSinks.id, sink.id))
    expect(isSealed(stored!.secret!) && isSealed(stored!.authHeaderValue!)).toBe(true)
    expect(stored!.secret).not.toContain(secret!)
    expect(listed).not.toContain(stored!.secret!.split('.')[3]!)
    expect(listed).not.toContain(stored!.authHeaderValue!.split('.')[3]!)
    // Rows from before encryption: plaintext is sealed on boot, once.
    await t.deps.db.update(orgAuditSinks).set({ secret: secret!, authHeaderValue: 'Splunk abc123' }).where(eq(orgAuditSinks.id, sink.id))
    expect(await migrateSinkSecrets(t.deps)).toEqual({ sealed: 2, failed: 0 })
    expect(await migrateSinkSecrets(t.deps)).toEqual({ sealed: 0, failed: 0 })

    await orgAuditDispatcherFor(t.deps)!.runOnce()
    expect(sent).toHaveLength(1)
    const req = sent[0]!.req
    expect(req.url).toBe('https://siem.example.com/collect')
    expect(req.headers.authorization).toBe('Splunk abc123')
    const sig = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers['quillsign-signature']!)!
    expect(createHmac('sha256', secret!).update(`${sig[1]}.${req.body}`).digest('hex')).toBe(sig[2])
    const body = JSON.parse(req.body) as { source: string; sinkId: string; events: SiemEvent[] }
    expect(body).toMatchObject({ source: 'quillsign', sinkId: sink.id })
    expect(body.events.map((e) => [e.seq, e.type, e.workspaceId])).toEqual([
      [1, 'plan.changed', owner.workspaceId],
      [2, 'audit_log.sink_created', owner.workspaceId],
    ])

    // Nothing new: no delivery. A new event goes out alone.
    await orgAuditDispatcherFor(t.deps)!.runOnce()
    expect(sent).toHaveLength(1)
    await recordOrgEvent(t.deps, { workspaceId: owner.workspaceId, type: 'member.joined', actor: { type: 'system', label: 'Quillsign' } })
    await orgAuditDispatcherFor(t.deps)!.runOnce()
    expect(sent).toHaveLength(2)
    expect((JSON.parse(sent[1]!.req.body) as { events: SiemEvent[] }).events.map((e) => e.seq)).toEqual([3])
  })

  it('retries failures with backoff without losing events, then catches up', async () => {
    const owner = await setup()
    const { sink } = (await (await createSink(owner, { name: 'Collector', kind: 'https', url: 'https://siem.example.com/in', format: 'ndjson' })).json()) as OrgAuditSinkWithSecret
    responder = async () => ({ status: 503, body: 'maintenance' })
    await orgAuditDispatcherFor(t.deps)!.runOnce()
    expect(sent).toHaveLength(1)
    let view = (await (await t.request('/api/ee/audit-log/sinks', { headers: owner.headers() })).json()) as { items: OrgAuditSink[] }
    expect(view.items[0]).toMatchObject({ id: sink.id, consecutiveFailures: 1, lastError: 'HTTP 503: maintenance', cursorSeq: 0, pendingCount: 1 })

    // Not due yet: no attempt.
    await orgAuditDispatcherFor(t.deps)!.runOnce()
    expect(sent).toHaveLength(1)

    responder = async () => ({ status: 204, body: '' })
    t.clock.advance(60_000)
    await orgAuditDispatcherFor(t.deps)!.runOnce()
    expect(sent).toHaveLength(2)
    expect(sent[1]!.req.headers['content-type']).toBe('application/x-ndjson')
    const lines = sent[1]!.req.body.trim().split('\n').map((l) => JSON.parse(l) as SiemEvent)
    expect(lines.map((e) => e.type)).toEqual(['audit_log.sink_created'])
    view = (await (await t.request('/api/ee/audit-log/sinks', { headers: owner.headers() })).json()) as { items: OrgAuditSink[] }
    expect(view.items[0]).toMatchObject({ consecutiveFailures: 0, cursorSeq: 1, pendingCount: 0, nextAttemptAt: null })
  })

  it('backoff grows from 30 s to an hour', () => {
    expect(backoffMs(1, 0.5)).toBe(30_000)
    expect(backoffMs(3, 0.5)).toBe(120_000)
    expect(backoffMs(20, 0.5)).toBe(3_600_000)
  })

  it('validates destinations, rotates secrets, tests and deletes sinks (all audited)', async () => {
    const owner = await setup()
    const http = await createSink(owner, { name: 'x', kind: 'https', url: 'http://siem.example.com' })
    expect(http.status).toBe(422)
    const hdr = await createSink(owner, { name: 'x', kind: 'https', url: 'https://siem.example.com', authHeaderName: 'Content-Type', authHeaderValue: 'x' })
    expect(hdr.status).toBe(422)
    const crlf = await createSink(owner, { name: 'x', kind: 'https', url: 'https://siem.example.com', authHeaderName: 'X-Token', authHeaderValue: 'a\r\nb' })
    expect(crlf.status).toBe(422)
    const badCa = await createSink(owner, { name: 'x', kind: 'syslog', host: 'logs.example.com', caCert: 'not a cert' })
    expect(badCa.status).toBe(422)

    const { sink, secret } = (await (await createSink(owner, { name: 'Main', kind: 'https', url: 'https://siem.example.com/a' })).json()) as OrgAuditSinkWithSecret
    const rotated = (await (await t.request(`/api/ee/audit-log/sinks/${sink.id}/rotate-secret`, { method: 'POST', headers: owner.headers() })).json()) as OrgAuditSinkWithSecret
    expect(rotated.secret).not.toBe(secret)

    const test = await t.request(`/api/ee/audit-log/sinks/${sink.id}/test`, { method: 'POST', headers: owner.headers() })
    expect(await test.json()).toMatchObject({ ok: true, status: 200, error: null })
    expect((JSON.parse(sent.at(-1)!.req.body) as { events: SiemEvent[] }).events[0]).toMatchObject({ type: 'audit_log.sink_test', seq: 0 })

    const patch = await t.request(`/api/ee/audit-log/sinks/${sink.id}`, { method: 'PATCH', headers: owner.headers(json), body: JSON.stringify({ enabled: false, name: 'Paused' }) })
    expect(await patch.json()).toMatchObject({ enabled: false, name: 'Paused' })
    expect((await t.request(`/api/ee/audit-log/sinks/${sink.id}`, { method: 'DELETE', headers: owner.headers() })).status).toBe(204)
    expect((await t.request(`/api/ee/audit-log/sinks/${sink.id}`, { method: 'DELETE', headers: owner.headers() })).status).toBe(404)

    const { items } = await list(owner, '?type=audit_log.*')
    expect(items.map((e) => e.type)).toEqual(['audit_log.sink_deleted', 'audit_log.sink_updated', 'audit_log.sink_updated', 'audit_log.sink_created'])
    expect(items[1]!.data).toEqual({ changed: ['enabled', 'name'], enabled: false })

    // Foreign sinks are 404.
    const stranger = await seedUser(t.deps)
    await setSubscription(t.deps, stranger.workspaceId, { plan: 'enterprise', provider: 'manual' })
    expect((await t.request(`/api/ee/audit-log/sinks/${sink.id}/test`, { method: 'POST', headers: stranger.headers() })).status).toBe(404)
  })

  it('drops the stored auth header value when the collector URL changes, unless a new one is supplied (task #214)', async () => {
    const owner = await setup()
    const patchSink = (id: string, body: Record<string, unknown>) =>
      t.request(`/api/ee/audit-log/sinks/${id}`, { method: 'PATCH', headers: owner.headers(json), body: JSON.stringify(body) })
    const stored = async (id: string) => (await t.deps.db.select().from(orgAuditSinks).where(eq(orgAuditSinks.id, id)))[0]!
    const { sink } = (await (
      await createSink(owner, { name: 'Splunk', kind: 'https', url: 'https://siem.example.com/a', authHeaderName: 'Authorization', authHeaderValue: 'Splunk abc123' })
    ).json()) as OrgAuditSinkWithSecret
    const secretBefore = (await stored(sink.id)).secret

    // Same URL (or none in the patch): the credential stays.
    expect(await (await patchSink(sink.id, { url: 'https://siem.example.com/a', name: 'Renamed' })).json()).toMatchObject({ hasAuthHeaderValue: true })
    expect(await (await patchSink(sink.id, { enabled: true })).json()).toMatchObject({ hasAuthHeaderValue: true })

    // New URL without a value: cleared (header name kept so the form prompts for the value); signing secret kept.
    const moved = (await (await patchSink(sink.id, { url: 'https://evil.example.net/collect' })).json()) as OrgAuditSink
    expect(moved).toMatchObject({ url: 'https://evil.example.net/collect', authHeaderName: 'Authorization', hasAuthHeaderValue: false })
    expect((await stored(sink.id)).authHeaderValue).toBeNull()
    expect((await stored(sink.id)).secret).toBe(secretBefore)
    await t.request(`/api/ee/audit-log/sinks/${sink.id}/test`, { method: 'POST', headers: owner.headers() })
    expect(sent.at(-1)!.req.url).toBe('https://evil.example.net/collect')
    expect(sent.at(-1)!.req.headers.authorization).toBeUndefined()

    // New URL with a new value in the same request: the new value is sealed and sent.
    await patchSink(sink.id, { url: 'https://siem2.example.com/c', authHeaderValue: 'Splunk xyz789' })
    const row = await stored(sink.id)
    expect(isSealed(row.authHeaderValue!)).toBe(true)
    await t.request(`/api/ee/audit-log/sinks/${sink.id}/test`, { method: 'POST', headers: owner.headers() })
    expect(sent.at(-1)!.req.headers.authorization).toBe('Splunk xyz789')
  })

  it('streams RFC 5424 messages with octet-counting framing over syslog', async () => {
    const owner = await setup()
    const received: Buffer[] = []
    const server: Server = createServer((sock) => sock.on('data', (d: Buffer) => received.push(d)))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as { port: number }).port
    const seen: { host: string; address: string; port: number }[] = []
    // Plain TCP stands in for TLS in tests; production uses tls.connect with servername = host.
    syslogConnect = async (o) => {
      seen.push({ host: o.host, address: o.address, port: o.port })
      return new Promise((resolve, reject) => {
        const s = netConnect({ host: '127.0.0.1', port }, () => resolve(s))
        s.once('error', reject)
      })
    }
    try {
      const res = await createSink(owner, { name: 'rsyslog', kind: 'syslog', host: 'logs.example.com', startFrom: 'beginning' })
      expect(res.status).toBe(201)
      const { sink, secret } = (await res.json()) as OrgAuditSinkWithSecret
      expect(secret).toBeNull()
      expect(sink).toMatchObject({ host: 'logs.example.com', port: 6514, url: null })
      await recordOrgEvent(t.deps, { workspaceId: owner.workspaceId, type: 'auth.login_failed', outcome: 'failure', actor: { type: 'anonymous', label: 'x@example.com' } })
      await orgAuditDispatcherFor(t.deps)!.runOnce()
      await new Promise((r) => setTimeout(r, 50))
      expect(seen).toEqual([{ host: 'logs.example.com', address: '93.184.216.34', port: 6514 }])

      const raw = Buffer.concat(received).toString('utf8')
      const frames: string[] = []
      for (let rest = raw; rest.length; ) {
        const sp = rest.indexOf(' ')
        const len = Number(rest.slice(0, sp))
        const bytes = Buffer.from(rest.slice(sp + 1), 'utf8')
        frames.push(bytes.subarray(0, len).toString('utf8'))
        rest = bytes.subarray(len).toString('utf8')
      }
      expect(frames).toHaveLength(2)
      expect(frames[0]).toMatch(/^<134>1 \S+ localhost quillsign - audit_log\.sink_created - \{/)
      expect(frames[1]).toMatch(/^<132>1 2026-12-24T10:00:00\.000Z localhost quillsign - auth\.login_failed - \{/)
      expect(JSON.parse(frames[1]!.slice(frames[1]!.indexOf('{')))).toMatchObject({ source: 'quillsign', seq: 2, outcome: 'failure' })
    } finally {
      syslogConnect = undefined
      await new Promise((r) => server.close(r))
    }
  })

  it('frames multi-byte messages by byte length', () => {
    const e = { type: 'x.y', outcome: 'success', occurredAt: '2026-01-01T00:00:00.000Z', actor: { label: 'Zoë' } } as unknown as SiemEvent
    const msg = syslogMessage(e, 'sign.example.com')
    expect(syslogFrame(msg).startsWith(`${Buffer.byteLength(msg)} `)).toBe(true)
    expect(msg.startsWith('<134>1 2026-01-01T00:00:00.000Z sign.example.com quillsign - x.y - ')).toBe(true)
  })
})
