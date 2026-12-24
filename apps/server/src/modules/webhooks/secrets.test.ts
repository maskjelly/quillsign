import type { CreateWebhookResponse, WebhookDeliveryDetail, WebhookEndpoint } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { isSealed, loadSecretBox } from '../../platform/secret-box'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { json } from '../envelopes/test-support'
import { webhookEndpoints } from './schema'
import { migrateWebhookSecrets } from './secrets'
import { verifyWebhookSignature } from './signature'

// Webhook signing secrets at rest (task #188): sealed in the database, never returned by read APIs,
// plaintext rows from before #188 migrated on boot (idempotent), key rotation re-seals.

let receiver: http.Server
let base = ''
let received: { headers: http.IncomingHttpHeaders; body: string }[] = []

beforeAll(async () => {
  receiver = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      received.push({ headers: req.headers, body })
      res.writeHead(200).end('ok')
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
  t = await createTestApp({ webhooksAllowPrivate: true })
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const storedSecret = async (id: string) =>
  (await t.deps.db.select({ s: webhookEndpoints.secret }).from(webhookEndpoints).where(eq(webhookEndpoints.id, id)))[0]!.s

async function create(): Promise<CreateWebhookResponse> {
  return json<CreateWebhookResponse>(await dana.request('/api/webhooks', { method: 'POST', json: { url: `${base}/hook`, events: ['envelope.sent'] } }), 201)
}

/** A synchronous test delivery; returns whether the receiver could verify it with `secret`. */
async function testSendVerifies(id: string, secret: string): Promise<boolean> {
  received = []
  const d = await json<WebhookDeliveryDetail>(await dana.request(`/api/webhooks/${id}/test`, { method: 'POST', json: {} }), 200)
  expect(d.status).toBe('succeeded')
  const r = received[0]!
  return verifyWebhookSignature(secret, r.headers['quillsign-signature'] as string, r.body, { now: t.deps.clock() }).ok
}

describe('webhook secrets at rest', () => {
  it('stores the secret sealed; no API response contains the plaintext or the stored ciphertext', async () => {
    const created = await create()
    const id = created.endpoint.id
    const stored = await storedSecret(id)
    expect(isSealed(stored)).toBe(true)
    expect(stored).not.toContain(created.secret)

    const bodies = [
      await (await dana.request('/api/webhooks')).text(),
      await (await dana.request(`/api/webhooks/${id}`)).text(),
      await (await dana.request(`/api/webhooks/${id}`, { method: 'PATCH', json: { description: 'x' } })).text(),
    ]
    for (const b of bodies) {
      expect(b).not.toContain(created.secret)
      expect(b).not.toContain(stored)
      expect(b).not.toContain(stored.split('.')[3]!)
    }
    expect(JSON.parse(bodies[1]!) as WebhookEndpoint).not.toHaveProperty('secret')

    expect(await testSendVerifies(id, created.secret)).toBe(true)

    const rotated = await json<CreateWebhookResponse>(await dana.request(`/api/webhooks/${id}/rotate-secret`, { method: 'POST', json: {} }), 200)
    const storedAfter = await storedSecret(id)
    expect(isSealed(storedAfter)).toBe(true)
    expect(JSON.stringify(rotated)).not.toContain(storedAfter)
    expect(await testSendVerifies(id, rotated.secret)).toBe(true)
  })

  it('migrates plaintext rows from before encryption, idempotently, and they keep delivering meanwhile', async () => {
    const created = await create()
    const id = created.endpoint.id
    await t.deps.db.update(webhookEndpoints).set({ secret: created.secret }).where(eq(webhookEndpoints.id, id))
    // Legacy plaintext still signs correctly before the migration runs.
    expect(await testSendVerifies(id, created.secret)).toBe(true)

    expect(await migrateWebhookSecrets(t.deps)).toEqual({ sealed: 1, failed: 0 })
    const stored = await storedSecret(id)
    expect(isSealed(stored)).toBe(true)
    expect(await migrateWebhookSecrets(t.deps)).toEqual({ sealed: 0, failed: 0 })
    expect(await storedSecret(id)).toBe(stored)
    expect(await testSendVerifies(id, created.secret)).toBe(true)
  })

  it('re-seals under a new key after rotation; a secret sealed with an unknown key fails delivery without retry', async () => {
    const k1 = randomBytes(32).toString('base64')
    const k2 = randomBytes(32).toString('base64')
    t.deps.secrets = loadSecretBox({ QUILLSIGN_SECRET_KEY: k1 }, { production: true })
    const created = await create()
    const id = created.endpoint.id
    const old = await storedSecret(id)

    t.deps.secrets = loadSecretBox({ QUILLSIGN_SECRET_KEY: k2, QUILLSIGN_SECRET_KEY_PREVIOUS: k1 }, { production: true })
    expect(await migrateWebhookSecrets(t.deps)).toEqual({ sealed: 1, failed: 0 })
    expect(await storedSecret(id)).not.toBe(old)
    t.deps.secrets = loadSecretBox({ QUILLSIGN_SECRET_KEY: k2 }, { production: true })
    expect(await testSendVerifies(id, created.secret)).toBe(true)

    t.deps.secrets = loadSecretBox({ QUILLSIGN_SECRET_KEY: randomBytes(32).toString('base64') }, { production: true })
    expect(await migrateWebhookSecrets(t.deps)).toEqual({ sealed: 0, failed: 1 })
    received = []
    const d = await json<WebhookDeliveryDetail>(await dana.request(`/api/webhooks/${id}/test`, { method: 'POST', json: {} }), 200)
    expect(d).toMatchObject({ status: 'failed', error: 'secret_unreadable' })
    expect(received).toHaveLength(0)
  })

  it('production without a key refuses to create a webhook with a clear message', async () => {
    t.deps.secrets = loadSecretBox({}, { production: true })
    const res = await dana.request('/api/webhooks', { method: 'POST', json: { url: `${base}/hook`, events: ['envelope.sent'] } })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/QUILLSIGN_SECRET_KEY/)
  })
})
