import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ApiError, Envelope, SignerView } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { readFixture } from '@quillsign/core/fonts-node'
import { setSubscription, users } from '@quillsign/server/plugin-api'
import { createTestApp, readOutbox, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { readSmsOutbox } from './adapter'

// Task #207: an SMS requirement saved under ee stays effective when the same database boots Community-only.
// Without the verifier, the signer link alone must not show, sign or download the document, and completion mail
// must not attach the PDF for that recipient.

const PHONE = '+14155550123'
const JSON_HEADERS = { 'content-type': 'application/json' }
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

let dir: string
const apps: TestApp[] = []
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close()
  await rm(dir, { recursive: true, force: true })
})

async function boot(withEe: boolean): Promise<TestApp> {
  const t = await createTestApp(
    { mode: 'cloud', databaseUrl: `file:${path.join(dir, 'quillsign.db')}`, dataDir: dir },
    withEe ? { plugins: [createEePlugin({ env: {} })] } : {},
  )
  apps.push(t)
  return t
}

async function json<T>(res: Response, status: number): Promise<T> {
  const body = await res.text()
  expect(res.status, body).toBe(status)
  return (body ? JSON.parse(body) : null) as T
}

const api = (t: TestApp, u: SeededUser, p: string, init: { method?: string; json?: unknown } = {}) =>
  t.request(p, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers: u.headers(init.json !== undefined ? JSON_HEADERS : {}),
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })

const signer = (t: TestApp, token: string, p = '', init: { json?: unknown; cookie?: string } = {}) => {
  const headers: Record<string, string> = {}
  if (init.json !== undefined) headers['content-type'] = 'application/json'
  if (init.cookie) headers.cookie = init.cookie
  return t.request(`/api/sign/${token}${p}`, {
    method: init.json !== undefined ? 'POST' : 'GET',
    headers,
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })
}

async function signWith(t: TestApp, token: string, cookie?: string): Promise<void> {
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }, cookie }), 200)
  await json(await signer(t, token, '/submit', { json: { values: [], signature: { method: 'draw', imagePng: TINY_PNG } }, cookie }), 200)
}

async function tokenFor(to: string, kind: 'sign_request' | 'completed' = 'sign_request', link: 'sign' | 'download' = 'sign'): Promise<string> {
  const mail = (await readOutbox(dir, { kind, to })).at(-1)
  expect(mail, `no ${kind} to ${to}`).toBeDefined()
  return mail!.meta.links[link]!.split('/sign/')[1]!
}

/** Under ee: a sent envelope where Ana must pass an SMS code and Ben needs only the link. */
async function sentUnderEe(t: TestApp) {
  const u = await seedUser(t.deps, { email: 'dana@example.com', name: 'Dana Okafor' })
  await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, u.userId))
  await setSubscription(t.deps, u.workspaceId, { plan: 'team', seats: 2, provider: 'manual' })
  const env = await json<Envelope>(await api(t, u, '/api/envelopes', { json: { title: 'Lease agreement', message: null } }), 201)
  const form = new FormData()
  form.set('file', new File([new Uint8Array(await readFixture('simple'))], 'lease.pdf', { type: 'application/pdf' }))
  const doc = await json<{ id: string }>(await t.request(`/api/envelopes/${env.id}/documents`, { method: 'POST', body: form, headers: u.headers() }), 201)
  const withRecipients = await json<Envelope>(
    await api(t, u, `/api/envelopes/${env.id}/recipients`, {
      method: 'PUT',
      json: { recipients: [
        { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
        { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
      ] },
    }),
    200,
  )
  const fields = withRecipients.recipients.map((r, i) => ({ recipientId: r.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60 + i * 80, w: 180, h: 48 }))
  await json<Envelope>(await api(t, u, `/api/envelopes/${env.id}/fields`, { method: 'PUT', json: { fields } }), 200)
  const ana = withRecipients.recipients.find((r) => r.email === 'ana@example.com')!
  await json(await api(t, u, `/api/ee/envelopes/${env.id}/sms-verification/${ana.id}`, { method: 'PUT', json: { phone: PHONE } }), 200)
  await json<Envelope>(await api(t, u, `/api/envelopes/${env.id}/send`, { json: {} }), 200)
  return { u, env, docId: doc.id }
}

describe('SMS requirements after switching to Community (task #207)', () => {
  it('denies view, signing and documents to an SMS signer when the verifier is not loaded', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-sms-edition-'))
    const ee = await boot(true)
    const { docId } = await sentUnderEe(ee)
    const anaToken = await tokenFor('ana@example.com')
    const benToken = await tokenFor('ben@example.com')
    await ee.close()
    apps.length = 0

    const community = await boot(false)
    const view = await json<SignerView>(await signer(community, anaToken), 200)
    expect(view).toMatchObject({ state: 'verification_required', documents: [], verification: { method: 'sms', locked: true, verified: false } })
    const consent = await json<ApiError>(await signer(community, anaToken, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 503)
    expect(consent.error.code).toBe('verification_unavailable')
    expect((await json<ApiError>(await signer(community, anaToken, '/submit', { json: { values: [], signature: { method: 'draw', imagePng: TINY_PNG } } }), 503)).error.code).toBe('verification_unavailable')
    expect((await signer(community, anaToken, `/documents/${docId}`)).status).toBe(503)

    // Ben never had an SMS requirement: unaffected.
    expect((await json<SignerView>(await signer(community, benToken), 200)).state).toBe('consent_required')
  })

  it('does not attach the PDF or open the download link for the SMS signer when completion happens in Community', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-sms-edition-'))
    const ee = await boot(true)
    const { u, env } = await sentUnderEe(ee)
    const anaToken = await tokenFor('ana@example.com')
    await json(await signer(ee, anaToken, '/sms/send', { json: {} }), 200)
    const code = (await readSmsOutbox(dir, { to: PHONE })).at(-1)!.meta.code
    const ok = await signer(ee, anaToken, '/sms/verify', { json: { code } })
    const smsCookie = ok.headers.getSetCookie().find((c) => c.startsWith('qs_signer_sms='))!.split(';')[0]!
    await json(ok, 200)
    await signWith(ee, anaToken, smsCookie)
    const benToken = await tokenFor('ben@example.com')
    await ee.close()
    apps.length = 0

    const community = await boot(false)
    await signWith(community, benToken)
    expect((await json<Envelope>(await api(community, u, `/api/envelopes/${env.id}`), 200)).status).toBe('completed')

    const [anaMail] = await readOutbox(dir, { kind: 'completed', to: 'ana@example.com' })
    const [benMail] = await readOutbox(dir, { kind: 'completed', to: 'ben@example.com' })
    expect(anaMail!.attachments).toEqual([])
    expect(benMail!.attachments).toHaveLength(1)

    const downloadToken = await tokenFor('ana@example.com', 'completed', 'download')
    expect(await json<SignerView>(await signer(community, downloadToken, '', { cookie: smsCookie }), 200)).toMatchObject({ state: 'verification_required', documents: [] })
    expect((await signer(community, downloadToken, '/completed', { cookie: smsCookie })).status).toBe(503)
  })
})
