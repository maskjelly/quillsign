import type { AuditTrail, CreateApiKeyResponse, Envelope, SignerView } from '@quillsign/core'
import { readFixture } from '@quillsign/core/fonts-node'
import { setSubscription, users } from '@quillsign/server/plugin-api'
import { eq } from 'drizzle-orm'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { normalizeAllowedOrigin, originAllowed } from './origins'
import type { EmbeddedSession } from './service'

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const HOST = 'https://app.example.com'

let t: TestApp
afterEach(() => t?.close())

async function body<T>(res: Response, status: number): Promise<T> {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  return (text ? JSON.parse(text) : null) as T
}

interface World { owner: SeededUser; bearer: string }

async function setup(plan: 'team' | 'pro' = 'team', origins: string[] = [HOST, 'https://*.partner.example']): Promise<World> {
  t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
  const owner = await seedUser(t.deps, { name: 'Dana Okafor', email: 'dana@sender.test' })
  await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, owner.userId)) // cloud: verified to send
  await setSubscription(t.deps, owner.workspaceId, { plan, seats: plan === 'team' ? 2 : null, provider: 'manual' })
  const key = await body<CreateApiKeyResponse>(
    await t.request('/api/api-keys', { method: 'POST', headers: owner.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ name: 'Acme portal' }) }),
    201,
  )
  if (plan === 'team') {
    await body(await t.request('/api/ee/embedded/settings', { method: 'PUT', headers: owner.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ allowedOrigins: origins }) }), 200)
  }
  return { owner, bearer: `Bearer ${key.secret}` }
}

/** Request as the sender's app (API key). */
function api(w: World, path: string, init: { method?: string; json?: unknown } = {}) {
  const headers: Record<string, string> = { authorization: w.bearer }
  if (init.json !== undefined) headers['content-type'] = 'application/json'
  return t.request(path, { method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'), headers, ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}) })
}

/** Sent envelope: Alice (embedded, order 1) then Bob (email, order 2), one signature field each. */
async function sentEnvelope(w: World, opts: { embedAlice?: boolean } = {}): Promise<{ env: Envelope; alice: string; bob: string }> {
  const draft = await body<Envelope>(await api(w, '/api/envelopes', { json: { title: 'Service agreement' } }), 201)
  const form = new FormData()
  form.set('file', new File([new Uint8Array(await readFixture('simple'))], 'agreement.pdf', { type: 'application/pdf' }))
  const doc = await body<{ id: string }>(await t.request(`/api/envelopes/${draft.id}/documents`, { method: 'POST', body: form, headers: { authorization: w.bearer } }), 201)
  const withRecipients = await body<Envelope>(
    await api(w, `/api/envelopes/${draft.id}/recipients`, {
      method: 'PUT',
      json: { recipients: [{ name: 'Alice Moreau', email: 'alice@customer.test', role: 'signer', routingOrder: 1 }, { name: 'Bob Lind', email: 'bob@customer.test', role: 'signer', routingOrder: 2 }] },
    }),
    200,
  )
  const [alice, bob] = withRecipients.recipients.map((r) => r.id) as [string, string]
  await body(
    await api(w, `/api/envelopes/${draft.id}/fields`, {
      method: 'PUT',
      json: { fields: [alice, bob].map((rid, i) => ({ recipientId: rid, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60 + i * 100, w: 180, h: 48 })) },
    }),
    200,
  )
  if (opts.embedAlice !== false) await body(await api(w, `/api/ee/embedded/envelopes/${draft.id}/recipients/${alice}`, { method: 'PUT', json: { embedded: true } }), 200)
  const env = await body<Envelope>(await api(w, `/api/envelopes/${draft.id}/send`, { json: {} }), 200)
  return { env, alice, bob }
}

const createSession = (w: World, envId: string, rid: string, json: Record<string, unknown> = {}) =>
  api(w, `/api/ee/embedded/envelopes/${envId}/recipients/${rid}/sessions`, { json })

const tokenOf = (s: EmbeddedSession) => s.url.split('/sign/')[1]!
const page = (token: string) => t.request(`/sign/${token}`)
const view = (token: string) => t.request(`/api/sign/${token}`)

describe('origin rules', () => {
  it('normalizes exact, wildcard and local origins and refuses anything that is not a bare origin', () => {
    const prod = { production: true }
    expect(normalizeAllowedOrigin(' HTTPS://App.Example.com/ ', prod)).toEqual({ ok: true, origin: 'https://app.example.com' })
    expect(normalizeAllowedOrigin('https://app.example.com:443', prod)).toEqual({ ok: true, origin: 'https://app.example.com' })
    expect(normalizeAllowedOrigin('https://*.example.com:8443', prod)).toEqual({ ok: true, origin: 'https://*.example.com:8443' })
    expect(normalizeAllowedOrigin('http://localhost:3000', { production: false })).toEqual({ ok: true, origin: 'http://localhost:3000' })
    for (const bad of ['*', 'https://*', 'https://*.com', 'http://app.example.com', 'http://localhost:3000', 'https://a.com/path', "https://a.com 'unsafe-inline'", 'https://a.com; script-src *', 'https://a.com:99999', 'javascript:alert(1)', 'https://user@a.com']) {
      expect(normalizeAllowedOrigin(bad, prod).ok, bad).toBe(false)
    }
    expect(originAllowed('https://eu.partner.example', ['https://*.partner.example'])).toBe(true)
    expect(originAllowed('https://partner.example', ['https://*.partner.example'])).toBe(false)
    expect(originAllowed('https://evilpartner.example', ['https://*.partner.example'])).toBe(false)
    expect(originAllowed('https://eu.partner.example:8443', ['https://*.partner.example'])).toBe(false)
  })
})

describe('embedded signing settings', () => {
  it('validates allowed origins (422 per entry), needs an admin session, and is locked without the entitlement', async () => {
    const w = await setup()
    const put = (headers: Record<string, string>, allowedOrigins: string[]) =>
      t.request('/api/ee/embedded/settings', { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ allowedOrigins }) })

    const bad = await body<{ error: { code: string; details: { path: string }[] } }>(await put(w.owner.headers(), [HOST, 'http://evil.test', 'https://x.test/p']), 422)
    expect(bad.error.details.map((d) => d.path)).toEqual(['allowedOrigins.1', 'allowedOrigins.2'])
    expect((await put({ authorization: w.bearer }, [HOST])).status).toBe(403) // API keys cannot change framing

    const ok = await body<{ allowedOrigins: string[] }>(await put(w.owner.headers(), ['https://APP.example.com/', HOST]), 200)
    expect(ok.allowedOrigins).toEqual([HOST])
    expect((await body<{ allowedOrigins: string[] }>(await t.request('/api/ee/embedded/settings', { headers: w.owner.headers() }), 200)).allowedOrigins).toEqual([HOST])

    await setSubscription(t.deps, w.owner.workspaceId, { plan: 'pro', provider: 'manual' })
    expect(await body(await put(w.owner.headers(), [HOST]), 402)).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'embedded_signing' } } })
  })
})

describe('embedded signing sessions', () => {
  it('sends no email to the embedded signer, creates a session with an API key only, and signs inside the frame', async () => {
    const w = await setup()
    const { env, alice, bob } = await sentEnvelope(w)
    expect(env.recipients.find((r) => r.id === alice)?.delivery).toBe('embedded')
    expect(await t.outbox({ kind: 'sign_request', to: 'alice@customer.test' })).toHaveLength(0)

    // Session cookies cannot create sessions; recipients not yet at their turn cannot get one.
    expect((await t.request(`/api/ee/embedded/envelopes/${env.id}/recipients/${alice}/sessions`, { method: 'POST', headers: w.owner.headers({ 'content-type': 'application/json' }), body: '{}' })).status).toBe(403)
    expect(await body(await createSession(w, env.id, bob), 409)).toMatchObject({ error: { code: 'not_your_turn' } })

    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice, { frameOrigin: HOST }), 201)
    expect(s).toMatchObject({ envelopeId: env.id, recipientId: alice, sessionSeconds: 3600, frameOrigins: [HOST] })
    expect(s.url).toMatch(/^http:\/\/localhost:5173\/sign\/[A-Za-z0-9_-]{43}$/)
    expect(new Date(s.openBy).getTime() - t.clock().getTime()).toBe(300_000)

    const v = await body<SignerView>(await view(tokenOf(s)), 200)
    expect(v.state).toBe('consent_required')
    expect(v.embedded).toEqual({ protocol: 1, messageOrigins: [HOST] })
    await body(await t.request(`/api/sign/${tokenOf(s)}/consent`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agreed: true, disclosureVersion: v.disclosure.version }) }), 200)
    const fieldId = v.fields.find((f) => f.mine)!.id
    const submit = await t.request(`/api/sign/${tokenOf(s)}/submit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values: [], signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'UTC' }),
    })
    expect(submit.status, await submit.clone().text()).toBe(200)
    expect(fieldId).toBeTruthy()
    // The next (email) signer is emailed as usual.
    expect(await t.outbox({ kind: 'sign_request', to: 'bob@customer.test' })).toHaveLength(1)

    const trail = await body<AuditTrail>(await t.request(`/api/envelopes/${env.id}/audit`, { headers: w.owner.headers() }), 200)
    expect(trail.chain.valid).toBe(true)
    const invited = trail.events.find((e) => e.type === 'recipient.invited' && e.data.recipientId === alice)!
    expect(invited.data.delivery).toBe('embedded')
    const opened = trail.events.find((e) => e.type === 'recipient.embedded_session')!
    expect(opened.actor.type).toBe('api_key')
    expect(opened.data).toMatchObject({ recipientId: alice, sessionId: s.sessionId, apiKeyName: 'Acme portal', authentication: 'sender_app', frameOrigin: HOST })
    for (const type of ['recipient.viewed', 'recipient.consented', 'recipient.signed'] as const) {
      expect(trail.events.find((e) => e.type === type && e.data.recipientId === alice)?.data.authentication, type).toBe('embedded')
    }
  })

  it('marks a sent email recipient embedded on first session and kills the emailed link; no reminders by email', async () => {
    const w = await setup()
    const { env, alice } = await sentEnvelope(w, { embedAlice: false })
    const mail = (await t.outbox({ kind: 'sign_request', to: 'alice@customer.test' })).at(-1)!
    const emailed = mail.meta.links.sign!.split('/sign/')[1]!
    await body(await view(emailed), 200)

    await body<EmbeddedSession>(await createSession(w, env.id, alice), 201)
    expect(await body(await view(emailed), 404)).toMatchObject({ error: { code: 'token_invalid' } })
    const after = await body<Envelope>(await api(w, `/api/envelopes/${env.id}`), 200)
    expect(after.recipients.find((r) => r.id === alice)?.delivery).toBe('embedded')
    expect(await body(await api(w, `/api/envelopes/${env.id}/recipients/${alice}/remind`, { json: {} }), 409)).toMatchObject({ error: { code: 'invalid_state' } })
    expect(await t.outbox({ kind: 'reminder', to: 'alice@customer.test' })).toHaveLength(0)
    const trail = await body<AuditTrail>(await t.request(`/api/envelopes/${env.id}/audit`, { headers: w.owner.headers() }), 200)
    expect(trail.events.find((e) => e.type === 'recipient.embedded_session')?.data.markedEmbedded).toBe(true)
    // Draft-only delivery switch.
    expect(await body(await api(w, `/api/ee/embedded/envelopes/${env.id}/recipients/${alice}`, { method: 'PUT', json: { embedded: false } }), 409)).toMatchObject({ error: { code: 'invalid_state' } })
  })

  it('refuses a frameOrigin outside the allowed list (422) and accepts one matching a wildcard', async () => {
    const w = await setup()
    const { env, alice } = await sentEnvelope(w)
    const bad = await body<{ error: { code: string; details: { path: string }[] } }>(await createSession(w, env.id, alice, { frameOrigin: 'https://evil.test' }), 422)
    expect(bad.error.details[0]?.path).toBe('frameOrigin')
    expect((await createSession(w, env.id, alice, { frameOrigin: 'https://*.partner.example' })).status).toBe(422)
    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice, { frameOrigin: 'https://eu.partner.example' }), 201)
    expect(s.frameOrigins).toEqual(['https://eu.partner.example'])
    expect((await page(tokenOf(s))).headers.get('content-security-policy')).toContain('frame-ancestors https://eu.partner.example;')
  })

  it('is locked without the embedded_signing entitlement', async () => {
    const w = await setup('pro')
    expect(await body(await api(w, '/api/ee/embedded/envelopes/env_x/recipients/rcp_x/sessions', { json: {} }), 402)).toMatchObject({ error: { code: 'feature_locked' } })
  })
})

describe('session expiry', () => {
  it('must be opened within the open window', async () => {
    const w = await setup()
    const { env, alice } = await sentEnvelope(w)
    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice, { openWithinSeconds: 60 }), 201)
    t.clock.advance(61_000)
    expect(await body(await view(tokenOf(s)), 410)).toMatchObject({ error: { code: 'token_expired' } })
    expect((await page(tokenOf(s))).headers.get('x-frame-options')).toBe('DENY')
    expect(await body(await createSession(w, env.id, alice, { openWithinSeconds: 5 }), 422)).toMatchObject({ error: { code: 'validation_failed' } })
  })

  it('lasts one hour from the first open, then expires even for downloads', async () => {
    const w = await setup()
    const { env, alice } = await sentEnvelope(w)
    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice), 201)
    t.clock.advance(120_000)
    await body(await view(tokenOf(s)), 200) // first open starts the session
    t.clock.advance(59 * 60_000)
    await body(await view(tokenOf(s)), 200)
    t.clock.advance(2 * 60_000)
    expect(await body(await view(tokenOf(s)), 410)).toMatchObject({ error: { code: 'token_expired' } })
  })

  it('can be revoked by the sender app', async () => {
    const w = await setup()
    const { env, alice } = await sentEnvelope(w)
    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice), 201)
    expect((await api(w, `/api/ee/embedded/sessions/${s.sessionId}`, { method: 'DELETE' })).status).toBe(204)
    expect(await body(await view(tokenOf(s)), 404)).toMatchObject({ error: { code: 'token_invalid' } })
    expect((await api(w, '/api/ee/embedded/sessions/ems_unknown', { method: 'DELETE' })).status).toBe(404)
  })
})

describe('frame policy (CSP frame-ancestors)', () => {
  it('only embedded signer pages may be framed, only by allowed origins, and only while entitled', async () => {
    const w = await setup()
    const { env, alice, bob } = await sentEnvelope(w)
    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice), 201)

    const embedded = await page(tokenOf(s))
    expect(embedded.headers.get('content-security-policy')).toContain(`frame-ancestors ${HOST} https://*.partner.example;`)
    expect(embedded.headers.get('content-security-policy')).not.toContain("frame-ancestors 'none'")
    expect(embedded.headers.get('x-frame-options')).toBeNull()
    // The API itself is never framable and carries no page CSP.
    expect((await view(tokenOf(s))).headers.get('x-frame-options')).toBe('DENY')

    // Bob's emailed link (after Alice signs), any other page, and unknown tokens: DENY.
    const bobToken = 'A'.repeat(43)
    for (const path of ['/', '/dashboard', `/sign/${bobToken}`, '/sign/not-a-token']) {
      const res = await t.request(path)
      expect(res.headers.get('content-security-policy'), path).toContain("frame-ancestors 'none'")
      expect(res.headers.get('x-frame-options'), path).toBe('DENY')
    }
    expect(bob).toBeTruthy()

    // Settings change applies to live sessions; losing the plan makes every page unframable again.
    await body(await t.request('/api/ee/embedded/settings', { method: 'PUT', headers: w.owner.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ allowedOrigins: ['https://other.example'] }) }), 200)
    expect((await page(tokenOf(s))).headers.get('content-security-policy')).toContain('frame-ancestors https://other.example;')
    await setSubscription(t.deps, w.owner.workspaceId, { plan: 'pro', provider: 'manual' })
    const locked = await page(tokenOf(s))
    expect(locked.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(locked.headers.get('x-frame-options')).toBe('DENY')
  })

  it("an emailed signer's page stays unframable", async () => {
    const w = await setup()
    const { env, alice } = await sentEnvelope(w)
    const s = await body<EmbeddedSession>(await createSession(w, env.id, alice), 201)
    const v = await body<SignerView>(await view(tokenOf(s)), 200)
    await body(await t.request(`/api/sign/${tokenOf(s)}/consent`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agreed: true, disclosureVersion: v.disclosure.version }) }), 200)
    await body(await t.request(`/api/sign/${tokenOf(s)}/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: [], signature: { method: 'draw', imagePng: TINY_PNG } }) }), 200)
    const mail = (await t.outbox({ kind: 'sign_request', to: 'bob@customer.test' })).at(-1)!
    const bobToken = mail.meta.links.sign!.split('/sign/')[1]!
    const res = await page(bobToken)
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    const bobView = await body<SignerView>(await view(bobToken), 200)
    expect(bobView.embedded).toBeUndefined()
  })
})
