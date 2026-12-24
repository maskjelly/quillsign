import type {
  ApiError, CreateWebhookResponse, SignerView, WebhookDeliveryDetail, WebhookDeliveryList, WebhookEndpoint, WebhookPayload,
} from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { eq } from 'drizzle-orm'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { setSubscription } from '../entitlements/index'
import { json, readyDraft, send, signer, TINY_PNG, tokenFor } from '../envelopes/test-support'
import { setWebhookTransport } from './deliver'
import { dispatchWebhookEvents } from './dispatch'
import { webhookTick } from './jobs'
import { webhookDeliveries } from './schema'
import { verifyWebhookSignature } from './signature'
import { createHttpTransport } from './transport'

// Webhooks end to end (task #105): CRUD + secret shown once, entitlement gate, lifecycle events delivered
// as signed JSON to a real local HTTP receiver, retries with backoff, delivery log, test send, SSRF.

interface Received { headers: http.IncomingHttpHeaders; body: string; path: string }
let receiver: http.Server
let base = ''
let received: Received[] = []
let respondWith = 200

beforeAll(async () => {
  receiver = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      received.push({ headers: req.headers, body, path: req.url ?? '' })
      res.writeHead(respondWith, { 'content-type': 'text/plain' }).end(respondWith === 200 ? 'ok' : 'nope')
    })
  })
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`
})
afterAll(async () => {
  receiver.closeAllConnections()
  await new Promise((r) => receiver.close(r))
})

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  received = []
  respondWith = 200
  // Self-host opt-in so deliveries can reach the loopback receiver; SSRF blocking is tested separately below.
  t = await createTestApp({ webhooksAllowPrivate: true })
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const ALL = ['envelope.sent', 'recipient.viewed', 'recipient.signed', 'recipient.declined', 'envelope.completed', 'envelope.voided', 'envelope.expired']

async function createHook(u: SignedInUser, body: Record<string, unknown> = {}): Promise<CreateWebhookResponse> {
  return json<CreateWebhookResponse>(await u.request('/api/webhooks', { method: 'POST', json: { url: `${base}/hook`, events: ALL, ...body } }), 201)
}

const payloads = () => received.map((r) => JSON.parse(r.body) as WebhookPayload)

async function sentEnvelope(recipients = [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer' as const, routingOrder: 1 }]) {
  const { envelope } = await readyDraft(t, dana, recipients, { extraFields: false })
  await send(dana, envelope.id)
  return envelope
}

describe('endpoint management', () => {
  it('creates with a secret shown once, lists/reads without it, updates, rotates and deletes', async () => {
    const created = await createHook(dana, { description: '  CRM sync ' })
    expect(created.secret).toMatch(/^whsec_/)
    expect(created.endpoint).toMatchObject({ url: `${base}/hook`, description: 'CRM sync', events: ALL, enabled: true, secretPrefix: created.secret.slice(0, 10) })

    const list = await json<{ items: WebhookEndpoint[] }>(await dana.request('/api/webhooks'), 200)
    expect(list.items).toEqual([created.endpoint])
    expect(JSON.stringify(list)).not.toContain(created.secret)
    const one = await dana.request(`/api/webhooks/${created.endpoint.id}`)
    expect(one.headers.get('cache-control')).toBe('private, no-store')
    expect(JSON.stringify(await json(one, 200))).not.toContain(created.secret)

    const updated = await json<WebhookEndpoint>(
      await dana.request(`/api/webhooks/${created.endpoint.id}`, { method: 'PATCH', json: { events: ['envelope.completed', 'envelope.completed'], enabled: false, description: null } }),
      200,
    )
    expect(updated).toMatchObject({ events: ['envelope.completed'], enabled: false, description: null })

    const rotated = await json<CreateWebhookResponse>(await dana.request(`/api/webhooks/${created.endpoint.id}/rotate-secret`, { method: 'POST', json: {} }), 200)
    expect(rotated.secret).not.toBe(created.secret)
    expect(rotated.endpoint.secretPrefix).toBe(rotated.secret.slice(0, 10))

    expect((await dana.request(`/api/webhooks/${created.endpoint.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await dana.request(`/api/webhooks/${created.endpoint.id}`)).status).toBe(404)
  })

  it('validates input and refuses local targets unless the self-host opt-in is set', async () => {
    const bad = async (body: Record<string, unknown>) => json<ApiError>(await dana.request('/api/webhooks', { method: 'POST', json: body }), 422)
    await bad({ url: 'ftp://example.com', events: ALL })
    await bad({ url: 'https://u:p@example.com', events: ALL })
    await bad({ url: 'https://example.com', events: [] })
    await bad({ url: 'https://example.com', events: ['envelope.created'] })

    const strict = await createTestApp()
    try {
      const u = await signupAndLogin(strict, { email: 'sam@example.com' })
      for (const url of ['http://localhost:8080/x', 'http://127.0.0.1/x', 'http://[::1]/x', 'http://169.254.169.254/latest', 'http://10.1.2.3/', 'http://app.localhost/']) {
        const err = await json<ApiError>(await u.request('/api/webhooks', { method: 'POST', json: { url, events: ALL } }), 422)
        expect(err.error.message).toMatch(/private, loopback or reserved/)
      }
      await json(await u.request('/api/webhooks', { method: 'POST', json: { url: 'http://hooks.example.com/x', events: ALL } }), 201)
    } finally {
      await strict.close()
    }
  })

  it('is scoped to the workspace and to owners/admins', async () => {
    const { endpoint } = await createHook(dana)
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect((await eve.request(`/api/webhooks/${endpoint.id}`)).status).toBe(404)
    expect((await eve.request(`/api/webhooks/${endpoint.id}`, { method: 'PATCH', json: { enabled: false } })).status).toBe(404)
    expect((await eve.request(`/api/webhooks/${endpoint.id}/deliveries`)).status).toBe(404)
    expect((await json<{ items: unknown[] }>(await eve.request('/api/webhooks'), 200)).items).toEqual([])
    expect((await t.request('/api/webhooks')).status).toBe(401)
    // Cookie mutation without CSRF token is refused.
    const noCsrf = await t.request('/api/webhooks', { method: 'POST', headers: { cookie: dana.jar.header(), 'content-type': 'application/json' }, body: JSON.stringify({ url: `${base}/x`, events: ALL }) })
    expect(noCsrf.status).toBe(403)
  })

  it('is gated by the webhooks entitlement in cloud mode (free locked, pro allowed; reads and deletes stay open)', async () => {
    const cloud = await createTestApp({ mode: 'cloud' })
    try {
      const u = await signupAndLogin(cloud, { email: 'cleo@example.com' })
      const body = { url: 'https://hooks.example.com/q', events: ALL }
      const locked = await json<ApiError>(await u.request('/api/webhooks', { method: 'POST', json: body }), 402)
      expect(locked.error).toMatchObject({ code: 'feature_locked', details: { feature: 'webhooks', plan: 'free', requiredPlan: 'pro' } })
      expect((await u.request('/api/webhooks')).status).toBe(200)

      await setSubscription(cloud.deps, u.workspaceId, { plan: 'pro', provider: 'manual' })
      const { endpoint } = await json<CreateWebhookResponse>(await u.request('/api/webhooks', { method: 'POST', json: body }), 201)
      // https only in cloud mode.
      const http1 = await json<ApiError>(await u.request('/api/webhooks', { method: 'POST', json: { ...body, url: 'http://hooks.example.com/q' } }), 422)
      expect(http1.error.message).toMatch(/https/)

      await setSubscription(cloud.deps, u.workspaceId, { plan: 'free', provider: 'manual' })
      expect((await u.request(`/api/webhooks/${endpoint.id}/test`, { method: 'POST', json: {} })).status).toBe(402)
      expect((await u.request(`/api/webhooks/${endpoint.id}`, { method: 'DELETE' })).status).toBe(204)
    } finally {
      await cloud.close()
    }
  })
})

describe('event delivery', () => {
  it('delivers lifecycle events as signed JSON, verifiable with the endpoint secret', async () => {
    const { endpoint, secret } = await createHook(dana)
    const envelope = await sentEnvelope()
    const token = await tokenFor(t, 'ana@example.com')

    // Signer views, consents and signs -> viewed, signed, completed (clock moves so events are ordered).
    t.clock.advance(1000)
    await json(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
    t.clock.advance(1000)
    const view = await json<SignerView>(await signer(t, token), 200)
    expect(view.state).toBe('ready')
    await json(await signer(t, token, '/submit', { json: { values: [], signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'UTC' } }), 200)

    await webhookTick(t.deps)
    const got = payloads()
    expect(got.map((p) => p.type)).toEqual(['envelope.sent', 'recipient.viewed', 'recipient.signed', 'envelope.completed'])

    for (const r of received) {
      expect(r.path).toBe('/hook')
      expect(r.headers['content-type']).toBe('application/json')
      expect(r.headers['user-agent']).toMatch(/^Quillsign-Webhooks/)
      expect(verifyWebhookSignature(secret, r.headers['quillsign-signature'] as string, r.body, { now: t.clock() })).toMatchObject({ ok: true })
      // A tampered body or another secret does not verify.
      expect(verifyWebhookSignature(secret, r.headers['quillsign-signature'] as string, r.body + ' ', { now: t.clock() }).ok).toBe(false)
      expect(verifyWebhookSignature('whsec_wrong', r.headers['quillsign-signature'] as string, r.body, { now: t.clock() }).ok).toBe(false)
      const p = JSON.parse(r.body) as WebhookPayload
      expect(r.headers['quillsign-event-id']).toBe(p.id)
      expect(r.headers['quillsign-event-type']).toBe(p.type)
      expect(r.headers['quillsign-delivery-attempt']).toBe('1')
      expect(p.workspaceId).toBe(dana.workspaceId)
      expect(p.data.envelope).toMatchObject({ id: envelope.id, title: envelope.title })
    }
    const signed = got.find((p) => p.type === 'recipient.signed')!
    expect(signed.data.recipient).toMatchObject({ name: 'Ana Silva', email: 'ana@example.com', role: 'signer' })
    expect(got.find((p) => p.type === 'envelope.completed')!.data.envelope).toMatchObject({ status: 'completed', completedSha256: expect.stringMatching(/^[0-9a-f]{64}$/) })

    // Idempotent: further ticks deliver nothing new.
    await webhookTick(t.deps)
    await dispatchWebhookEvents(t.deps)
    expect(received).toHaveLength(4)

    const log = await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries`), 200)
    expect(log.items).toHaveLength(4)
    expect(log.items.every((d) => d.status === 'succeeded' && d.attempts === 1 && d.responseStatus === 200)).toBe(true)
  })

  it('sends decline and void reasons; respects subscriptions, disabled endpoints and creation time', async () => {
    await sentEnvelope() // before any endpoint exists: never delivered
    await webhookTick(t.deps)
    t.clock.advance(1000)
    const { endpoint: onlyVoid } = await createHook(dana, { events: ['envelope.voided'], url: `${base}/void` })
    const { endpoint: disabled } = await createHook(dana, { enabled: false, url: `${base}/off` })
    const { endpoint: declines } = await createHook(dana, { events: ['recipient.declined'], url: `${base}/decline` })
    t.clock.advance(1000)

    const a = await sentEnvelope()
    await json(await dana.request(`/api/envelopes/${a.id}/void`, { method: 'POST', json: { reason: 'Wrong version' } }), 200)
    await sentEnvelope([{ name: 'Bo Lind', email: 'bo@example.com', role: 'signer', routingOrder: 1 }])
    const bo = await tokenFor(t, 'bo@example.com')
    await json(await signer(t, bo, '/decline', { json: { reason: 'Price is wrong' } }), 200)

    await webhookTick(t.deps)
    expect(received.map((r) => r.path).sort()).toEqual(['/decline', '/void'])
    const voided = payloads().find((p) => p.type === 'envelope.voided')!
    expect(voided.data).toMatchObject({ reason: 'Wrong version', envelope: { id: a.id, status: 'voided' } })
    const declined = payloads().find((p) => p.type === 'recipient.declined')!
    expect(declined.data).toMatchObject({ reason: 'Price is wrong', recipient: { email: 'bo@example.com', status: 'declined' }, envelope: { status: 'declined' } })
    expect(onlyVoid.id).not.toBe(declines.id)
    expect((await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${disabled.id}/deliveries`), 200)).items).toEqual([])
  })

  it('retries failures with backoff, then succeeds; gives up after the last attempt', async () => {
    const { endpoint } = await createHook(dana, { events: ['envelope.sent'] })
    respondWith = 500
    await sentEnvelope()
    await webhookTick(t.deps)
    let [d] = (await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries`), 200)).items
    expect(d).toMatchObject({ status: 'pending', attempts: 1, responseStatus: 500, error: 'HTTP 500' })
    const next = new Date(d!.nextAttemptAt!).getTime() - t.clock().getTime()
    expect(next).toBeGreaterThanOrEqual(54_000)
    expect(next).toBeLessThanOrEqual(66_000)

    // Not due yet: nothing is sent.
    await webhookTick(t.deps)
    expect(received).toHaveLength(1)

    t.clock.advance(70_000)
    respondWith = 200
    await webhookTick(t.deps)
    ;[d] = (await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries`), 200)).items
    expect(d).toMatchObject({ status: 'succeeded', attempts: 2, responseStatus: 200, error: null, nextAttemptAt: null })
    expect(received[1]!.headers['quillsign-delivery-attempt']).toBe('2')
    expect(received[1]!.headers['quillsign-event-id']).toBe(received[0]!.headers['quillsign-event-id'])

    // A failing endpoint: 8 attempts over ~1.7 days, then failed.
    respondWith = 503
    await sentEnvelope([{ name: 'Cy Watts', email: 'cy@example.com', role: 'signer', routingOrder: 1 }])
    for (let i = 0; i < 12; i++) {
      await webhookTick(t.deps)
      t.clock.advance(26 * 3600_000)
    }
    const failed = (await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries?status=failed`), 200)).items
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({ attempts: 8, error: 'HTTP 503', nextAttemptAt: null })

    // Manual resend of the failed delivery.
    respondWith = 200
    const requeued = await json<WebhookDeliveryDetail>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries/${failed[0]!.id}/retry`, { method: 'POST', json: {} }), 202)
    expect(requeued.status).toBe('pending')
    await webhookTick(t.deps)
    const detail = await json<WebhookDeliveryDetail>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries/${failed[0]!.id}`), 200)
    expect(detail).toMatchObject({ status: 'succeeded', responseBody: 'ok' })
    expect(JSON.parse(detail.requestBody)).toMatchObject({ type: 'envelope.sent' })
  })

  it('test-send delivers a signed webhook.test synchronously and logs it; the log paginates', async () => {
    const { endpoint, secret } = await createHook(dana)
    const res = await json<WebhookDeliveryDetail>(await dana.request(`/api/webhooks/${endpoint.id}/test`, { method: 'POST', json: {} }), 200)
    expect(res).toMatchObject({ eventType: 'webhook.test', status: 'succeeded', attempts: 1, responseStatus: 200 })
    expect(received).toHaveLength(1)
    expect(JSON.parse(received[0]!.body)).toMatchObject({ type: 'webhook.test', workspaceId: dana.workspaceId })
    expect(verifyWebhookSignature(secret, received[0]!.headers['quillsign-signature'] as string, received[0]!.body, { now: t.clock() }).ok).toBe(true)

    // A failed test is not retried.
    respondWith = 500
    const failed = await json<WebhookDeliveryDetail>(await dana.request(`/api/webhooks/${endpoint.id}/test`, { method: 'POST', json: {} }), 200)
    expect(failed).toMatchObject({ status: 'failed', responseStatus: 500, responseBody: 'nope', nextAttemptAt: null })

    for (let i = 0; i < 3; i++) {
      t.clock.advance(1000)
      await dana.request(`/api/webhooks/${endpoint.id}/test`, { method: 'POST', json: {} })
    }
    const p1 = await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries?limit=2`), 200)
    expect(p1.items).toHaveLength(2)
    const p2 = await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries?limit=2&cursor=${p1.nextCursor}`), 200)
    const p3 = await json<WebhookDeliveryList>(await dana.request(`/api/webhooks/${endpoint.id}/deliveries?limit=2&cursor=${p2.nextCursor}`), 200)
    expect(p3.nextCursor).toBeNull()
    const ids = [...p1.items, ...p2.items, ...p3.items].map((d) => d.id)
    expect(new Set(ids).size).toBe(5)
  })
})

describe('SSRF protection at delivery time', () => {
  it('never contacts an endpoint whose hostname resolves to a private address (permanent failure, no retry)', async () => {
    const strict = await createTestApp()
    try {
      const u = await signupAndLogin(strict, { email: 'sam@example.com' })
      // DNS answers 127.0.0.1 for a public-looking name (e.g. a rebinding attack after the URL was saved).
      setWebhookTransport(strict.deps, createHttpTransport({ requireHttps: false, allowPrivate: false, resolver: async () => [{ address: '127.0.0.1', family: 4 }] }))
      const port = new URL(base).port
      const { endpoint } = await json<CreateWebhookResponse>(
        await u.request('/api/webhooks', { method: 'POST', json: { url: `http://hooks.example.com:${port}/hook`, events: ALL } }),
        201,
      )
      const res = await json<WebhookDeliveryDetail>(await u.request(`/api/webhooks/${endpoint.id}/test`, { method: 'POST', json: {} }), 200)
      expect(res).toMatchObject({ status: 'failed', error: 'blocked_address', responseStatus: null })

      // Lifecycle deliveries fail permanently on the first attempt as well.
      const { envelope } = await readyDraft(strict, u, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }], { extraFields: false })
      await send(u, envelope.id)
      await webhookTick(strict.deps)
      const rows = await strict.deps.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.eventType, 'envelope.sent'))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ status: 'failed', attempts: 1, error: 'blocked_address', nextAttemptAt: null })
      expect(received).toHaveLength(0)
    } finally {
      await strict.close()
    }
  })
})
