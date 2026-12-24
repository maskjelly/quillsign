import type { ApiError, AuditTrail, CertificateInput, Envelope, SignerView, SmsRecipientSetting, SmsSendResponse, SmsUsage, SmsVerificationList } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { readFixture } from '@quillsign/core/fonts-node'
import { setSubscription, users } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEePlugin } from '../index'
import { readSmsOutbox, type SmsSender } from './adapter'
import { CODE_TTL_MS, MAX_ATTEMPTS_PER_CODE, RESEND_COOLDOWN_MS } from './codes'

// SMS verification for signers (task #109): sender configuration, signer gate, codes, limits, metering, audit.

// Pass-through spy on completion rendering, so tests can read the CertificateInput completion built (task #129).
// Rendering runs in a worker thread (#154), where a spy is not seen: wrap the server's main-thread entry point.
const certificateInputs = vi.hoisted(() => [] as CertificateInput[])
vi.mock('../../../../apps/server/src/modules/completion/render-pool', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../apps/server/src/modules/completion/render-pool')>()
  return {
    ...real,
    renderCompletionBounded: (input: Parameters<typeof real.renderCompletionBounded>[0], onWarning?: (message: string) => void) => {
      certificateInputs.push(input.certificate)
      return real.renderCompletionBounded(input, onWarning)
    },
  }
})

const PHONE = '+14155550123'
const MASKED = '+1 ••••••0123'
const JSON_HEADERS = { 'content-type': 'application/json' }

let t: TestApp
afterEach(() => t?.close())

async function json<T>(res: Response, status: number): Promise<T> {
  const body = await res.text()
  expect(res.status, body).toBe(status)
  return (body ? JSON.parse(body) : null) as T
}

async function setup(opts: { plan?: 'free' | 'team'; seats?: number; env?: Record<string, string>; sender?: SmsSender | null } = {}) {
  const env = opts.env ?? {}
  t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env, ...(opts.sender !== undefined ? { sms: { sender: opts.sender } } : {}) })] })
  const owner = await seedUser(t.deps, { email: 'dana@example.com', name: 'Dana Okafor' })
  await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, owner.userId))
  await setSubscription(t.deps, owner.workspaceId, { plan: opts.plan ?? 'team', seats: opts.seats ?? 2, provider: 'manual' })
  return owner
}

const api = (u: SeededUser, path: string, init: { method?: string; json?: unknown } = {}) =>
  t.request(path, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers: u.headers(init.json !== undefined ? JSON_HEADERS : {}),
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })

interface Signer { name: string; email: string; accessCode?: string; role?: 'signer' | 'cc' }

async function draft(u: SeededUser, signers: Signer[]): Promise<Envelope> {
  const env = await json<Envelope>(await api(u, '/api/envelopes', { json: { title: 'Lease agreement', message: null } }), 201)
  const form = new FormData()
  form.set('file', new File([new Uint8Array(await readFixture('simple'))], 'lease.pdf', { type: 'application/pdf' }))
  const doc = await json<{ id: string }>(await t.request(`/api/envelopes/${env.id}/documents`, { method: 'POST', body: form, headers: u.headers() }), 201)
  const withRecipients = await json<Envelope>(
    await api(u, `/api/envelopes/${env.id}/recipients`, {
      method: 'PUT',
      json: { recipients: signers.map((s, i) => ({ name: s.name, email: s.email, role: s.role ?? 'signer', routingOrder: 1 + i * 0, ...(s.accessCode ? { accessCode: s.accessCode } : {}) })) },
    }),
    200,
  )
  const fields = withRecipients.recipients
    .filter((r) => r.role === 'signer')
    .map((r, i) => ({ recipientId: r.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60 + i * 80, w: 180, h: 48 }))
  return json<Envelope>(await api(u, `/api/envelopes/${env.id}/fields`, { method: 'PUT', json: { fields } }), 200)
}

const putPhone = (u: SeededUser, envelopeId: string, recipientId: string, phone: string) =>
  api(u, `/api/ee/envelopes/${envelopeId}/sms-verification/${recipientId}`, { method: 'PUT', json: { phone } })

const send = async (u: SeededUser, id: string) => json<Envelope>(await api(u, `/api/envelopes/${id}/send`, { json: {} }), 200)

async function tokenFor(to: string): Promise<string> {
  const mail = (await t.outbox({ kind: 'sign_request', to })).at(-1)
  expect(mail, `no sign_request to ${to}`).toBeDefined()
  return mail!.meta.links.sign!.split('/sign/')[1]!
}

const signer = (token: string, path = '', init: { json?: unknown; cookie?: string } = {}) => {
  const headers: Record<string, string> = {}
  if (init.json !== undefined) headers['content-type'] = 'application/json'
  if (init.cookie) headers.cookie = init.cookie
  return t.request(`/api/sign/${token}${path}`, {
    method: init.json !== undefined ? 'POST' : 'GET',
    headers,
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })
}

const sendSms = (token: string, cookie?: string) => signer(token, '/sms/send', { json: {}, cookie })
const verifySms = (token: string, code: string, cookie?: string) => signer(token, '/sms/verify', { json: { code }, cookie })
const lastCode = async () => (await readSmsOutbox(t.dataDir, { to: PHONE })).at(-1)!.meta.code
const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

/** A sent envelope whose single signer must pass an SMS code. */
async function sentWithSms(u: SeededUser, extra: Partial<Signer> = {}) {
  const env = await draft(u, [{ name: 'Ana Silva', email: 'ana@example.com', ...extra }])
  const rid = env.recipients[0]!.id
  await json<SmsRecipientSetting>(await putPhone(u, env.id, rid, '+1 (415) 555-0123'), 200)
  await send(u, env.id)
  return { env, rid, token: await tokenFor('ana@example.com') }
}

describe('sender configuration', () => {
  it('is locked without the sms_verification entitlement (402) and validates E.164 numbers', async () => {
    const free = await setup({ plan: 'free' })
    const env = await draft(free, [{ name: 'Ana', email: 'ana@example.com' }])
    const locked = await json<ApiError>(await putPhone(free, env.id, env.recipients[0]!.id, PHONE), 402)
    expect(locked.error).toMatchObject({ code: 'feature_locked', details: { feature: 'sms_verification', requiredPlan: 'team' } })

    await setSubscription(t.deps, free.workspaceId, { plan: 'team', seats: 2, provider: 'manual' })
    const bad = await json<ApiError>(await putPhone(free, env.id, env.recipients[0]!.id, '415 555 0123'), 422)
    expect(bad.error.code).toBe('validation_failed')
    expect((await putPhone(free, env.id, 'rcp_missing', PHONE)).status).toBe(404)
  })

  it('stores the number but only ever returns it masked; cc recipients are refused; DELETE turns it off', async () => {
    const u = await setup()
    const env = await draft(u, [
      { name: 'Ana', email: 'ana@example.com' },
      { name: 'Cy', email: 'cy@example.com', role: 'cc' },
    ])
    const [ana, cy] = env.recipients
    const saved = await json<SmsRecipientSetting>(await putPhone(u, env.id, ana!.id, '00 1 415-555-0123'), 200)
    expect(saved).toEqual({ recipientId: ana!.id, phoneMasked: MASKED, verifiedAt: null, locked: false })
    expect((await json<ApiError>(await putPhone(u, env.id, cy!.id, PHONE), 422)).error.code).toBe('validation_failed')

    const list = await api(u, `/api/ee/envelopes/${env.id}/sms-verification`)
    const text = await list.clone().text()
    expect(text).not.toContain('5550123')
    expect(await json<SmsVerificationList>(list, 200)).toEqual({ available: true, items: [saved] })

    // Another workspace cannot see or change it (404, not 403).
    const stranger = await seedUser(t.deps)
    expect((await api(stranger, `/api/ee/envelopes/${env.id}/sms-verification`)).status).toBe(404)
    expect((await putPhone(stranger, env.id, ana!.id, PHONE)).status).toBe(404)

    expect((await api(u, `/api/ee/envelopes/${env.id}/sms-verification/${ana!.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await json<SmsVerificationList>(await api(u, `/api/ee/envelopes/${env.id}/sms-verification`), 200)).items).toEqual([])
  })

  it('cannot be turned on when no SMS provider is configured', async () => {
    const u = await setup({ sender: null })
    const env = await draft(u, [{ name: 'Ana', email: 'ana@example.com' }])
    expect((await json<SmsVerificationList>(await api(u, `/api/ee/envelopes/${env.id}/sms-verification`), 200)).available).toBe(false)
    expect((await json<ApiError>(await putPhone(u, env.id, env.recipients[0]!.id, PHONE), 409)).error.code).toBe('invalid_state')
  })
})

describe('signer verification', () => {
  it('hides the document until the texted code is entered, then unlocks this browser only', async () => {
    const u = await setup()
    const { env, token } = await sentWithSms(u)
    expect((await readSmsOutbox(t.dataDir)).length).toBe(0) // nothing is texted until the signer asks

    const locked = await json<SignerView>(await signer(token), 200)
    expect(locked).toMatchObject({ state: 'verification_required', documents: [], fields: [] })
    expect(locked.verification).toMatchObject({ method: 'sms', verified: false, phoneMasked: MASKED, codeSent: false, sendsLeft: 5, attemptsLeft: 10, locked: false })
    expect(JSON.stringify(locked)).not.toContain('5550123')
    expect(locked.recipient.status).toBe('sent') // not viewed yet
    const consent = { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }
    expect((await json<ApiError>(await signer(token, '/consent', { json: consent }), 403)).error.code).toBe('verification_required')
    expect((await signer(token, `/documents/${env.documents[0]!.id}`)).status).toBe(403)

    const sent = await json<SmsSendResponse>(await sendSms(token), 200)
    expect(sent.verification).toMatchObject({ codeSent: true, sendsLeft: 4, codeExpiresAt: new Date(t.clock().getTime() + CODE_TTL_MS).toISOString() })
    const [sms] = await readSmsOutbox(t.dataDir)
    expect(sms!.to).toBe(PHONE)
    expect(sms!.body).toContain(`is ${sms!.meta.code}.`)
    expect(sms!.body).toContain(`@localhost #${sms!.meta.code}`)
    expect(sms!.body).not.toContain('Lease agreement')

    // Resend cooldown.
    const tooSoon = await sendSms(token)
    expect(tooSoon.status).toBe(429)
    expect(tooSoon.headers.get('retry-after')).toBe(String(RESEND_COOLDOWN_MS / 1000))

    const wrong = await json<ApiError>(await verifySms(token, wrongCode(sms!.meta.code)), 403)
    expect(wrong.error).toMatchObject({ code: 'verification_required', details: { attemptsLeft: 9, codeBurned: false } })
    expect((await json<ApiError>(await verifySms(token, 'abc'), 422)).error.code).toBe('validation_failed')

    const ok = await verifySms(token, sms!.meta.code.replace(/(\d{3})/, '$1 '))
    const cookie = ok.headers.getSetCookie().find((c) => c.startsWith('qs_signer_sms='))!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Path=\/api\/sign/)
    const view = await json<SignerView>(ok, 200)
    expect(view.state).toBe('consent_required')
    expect(view.documents).toHaveLength(1)
    expect(view.recipient.status).toBe('viewed')
    const session = cookie.split(';')[0]!

    // The code is single-use; the session works; another browser stays locked.
    expect((await json<ApiError>(await verifySms(token, sms!.meta.code), 409)).error.code).toBe('invalid_state')
    expect((await json<SignerView>(await signer(token, '', { cookie: session }), 200)).verification).toMatchObject({ verified: true })
    expect((await json<SignerView>(await signer(token), 200)).state).toBe('verification_required')
    expect((await signer(token, '/consent', { json: consent, cookie: session })).status).toBe(200)

    // Sender sees the verification; the audit chain has the SMS events with masked numbers only.
    const list = await json<SmsVerificationList>(await api(u, `/api/ee/envelopes/${env.id}/sms-verification`), 200)
    expect(list.items[0]!.verifiedAt).toBe(t.clock().toISOString())
    const trail = await json<AuditTrail>(await api(u, `/api/envelopes/${env.id}/audit`), 200)
    expect(trail.chain.valid).toBe(true)
    const types = trail.events.map((e) => e.type)
    expect(types.filter((x) => x === 'recipient.sms_sent')).toHaveLength(1)
    expect(types.filter((x) => x === 'recipient.sms_failed')).toHaveLength(1)
    expect(types.filter((x) => x === 'recipient.sms_verified')).toHaveLength(1)
    expect(types.indexOf('recipient.sms_verified')).toBeLessThan(types.indexOf('recipient.viewed'))
    expect(trail.events.find((e) => e.type === 'recipient.sms_sent')!.data).toMatchObject({ phoneMasked: MASKED, recipientName: 'Ana Silva' })
    expect(JSON.stringify(trail)).not.toContain('5550123')
    expect(JSON.stringify(trail)).not.toContain(sms!.meta.code)

    // Usage is metered for the workspace (Team: 50 credits x 2 seats).
    expect(await json<SmsUsage>(await api(u, '/api/ee/sms/usage'), 200)).toEqual({ period: '2026-12', included: 100, used: 1, overage: 0, hardCap: 400 })
  })

  it('burns a code after 5 wrong tries, locks the recipient after 10, and the sender unlocks by re-saving', async () => {
    const u = await setup()
    const { env, rid, token } = await sentWithSms(u)
    await json<SmsSendResponse>(await sendSms(token), 200)
    let code = await lastCode()
    for (let i = 1; i < MAX_ATTEMPTS_PER_CODE; i++) expect((await verifySms(token, wrongCode(code))).status).toBe(403)
    const burned = await json<ApiError>(await verifySms(token, wrongCode(code)), 403)
    expect(burned.error.details).toMatchObject({ attemptsLeft: 5, codeBurned: true })
    expect((await json<ApiError>(await verifySms(token, code), 409)).error.code).toBe('invalid_state') // burned

    t.clock.advance(RESEND_COOLDOWN_MS)
    await json<SmsSendResponse>(await sendSms(token), 200)
    code = await lastCode()
    for (let i = 1; i < 5; i++) expect((await verifySms(token, wrongCode(code))).status).toBe(403)
    expect((await json<ApiError>(await verifySms(token, wrongCode(code)), 423)).error.code).toBe('verification_locked')
    expect((await verifySms(token, code)).status).toBe(423)
    t.clock.advance(RESEND_COOLDOWN_MS)
    expect((await sendSms(token)).status).toBe(423)
    const view = await json<SignerView>(await signer(token), 200)
    expect(view.verification).toMatchObject({ locked: true, attemptsLeft: 0 })
    expect((await json<SmsVerificationList>(await api(u, `/api/ee/envelopes/${env.id}/sms-verification`), 200)).items[0]!.locked).toBe(true)

    // Re-saving (while sent) unlocks, is audited as a correction, and the old code stays dead.
    await json<SmsRecipientSetting>(await putPhone(u, env.id, rid, PHONE), 200)
    expect((await json<ApiError>(await verifySms(token, code), 409)).error.code).toBe('invalid_state')
    await json<SmsSendResponse>(await sendSms(token), 200)
    expect((await verifySms(token, await lastCode())).status).toBe(200)
    const trail = await json<AuditTrail>(await api(u, `/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.find((e) => e.type === 'recipient.corrected')!.data).toMatchObject({ change: 'sms_verification', phoneMasked: MASKED })
    expect(trail.events.filter((e) => e.type === 'recipient.sms_failed')).toHaveLength(10)
  })

  it('expires codes after 10 minutes and caps sends at 5 per day', async () => {
    const u = await setup()
    const { token } = await sentWithSms(u)
    await json<SmsSendResponse>(await sendSms(token), 200)
    const code = await lastCode()
    t.clock.advance(CODE_TTL_MS + 1)
    expect((await json<ApiError>(await verifySms(token, code), 409)).error.details).toMatchObject({ reason: 'code_expired' })
    expect((await json<SignerView>(await signer(token), 200)).verification).toMatchObject({ codeSent: false })

    for (let i = 0; i < 4; i++) {
      t.clock.advance(RESEND_COOLDOWN_MS)
      expect((await sendSms(token)).status).toBe(200)
    }
    t.clock.advance(RESEND_COOLDOWN_MS)
    const capped = await json<ApiError>(await sendSms(token), 429)
    expect(capped.error.code).toBe('rate_limited')
    expect((await json<SignerView>(await signer(token), 200)).verification).toMatchObject({ sendsLeft: 0 })
    expect((await readSmsOutbox(t.dataDir)).length).toBe(5)
  })

  it('asks for the access code first, then the SMS code', async () => {
    const u = await setup()
    const { token } = await sentWithSms(u, { accessCode: 'tulip-42' })
    expect((await json<SignerView>(await signer(token), 200)).state).toBe('access_code_required')
    expect((await json<ApiError>(await sendSms(token), 403)).error.code).toBe('access_code_required')

    const ac = await signer(token, '/access-code', { json: { code: 'tulip-42' } })
    const acCookie = ac.headers.getSetCookie().find((c) => c.startsWith('qs_signer='))!.split(';')[0]!
    const afterCode = await json<SignerView>(ac, 200)
    expect(afterCode).toMatchObject({ state: 'verification_required', documents: [] })
    expect(afterCode.recipient.status).toBe('sent')

    await json<SmsSendResponse>(await sendSms(token, acCookie), 200)
    const ok = await verifySms(token, await lastCode(), acCookie)
    expect((await json<SignerView>(ok, 200)).state).toBe('consent_required')
    const smsCookie = ok.headers.getSetCookie().find((c) => c.startsWith('qs_signer_sms='))!.split(';')[0]!
    expect((await json<SignerView>(await signer(token, '', { cookie: `${acCookie}; ${smsCookie}` }), 200)).state).toBe('consent_required')
    expect((await json<SignerView>(await signer(token, '', { cookie: smsCookie }), 200)).state).toBe('access_code_required')
  })

  it('leaves recipients without SMS untouched and 404s the SMS endpoints for them', async () => {
    const u = await setup()
    const env = await draft(u, [{ name: 'Ana', email: 'ana@example.com' }])
    await send(u, env.id)
    const token = await tokenFor('ana@example.com')
    const view = await json<SignerView>(await signer(token), 200)
    expect(view.state).toBe('consent_required')
    expect(view.verification ?? null).toBeNull()
    expect((await sendSms(token)).status).toBe(404)
  })
})

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

async function signWith(token: string, cookie?: string): Promise<void> {
  await json<SignerView>(await signer(token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }, cookie }), 200)
  await json(await signer(token, '/submit', { json: { values: [], signature: { method: 'draw', imagePng: TINY_PNG } }, cookie }), 200)
}

describe('completion (task #129)', () => {
  it('mails SMS-protected signers the link only (which still asks for the code) and lists the SMS code on the certificate', async () => {
    certificateInputs.length = 0
    const u = await setup()
    const env = await draft(u, [
      { name: 'Ana Silva', email: 'ana@example.com' },
      { name: 'Ben Ito', email: 'ben@example.com' },
    ])
    const ana = env.recipients.find((r) => r.email === 'ana@example.com')!
    await json<SmsRecipientSetting>(await putPhone(u, env.id, ana.id, PHONE), 200)
    await send(u, env.id)

    const anaToken = await tokenFor('ana@example.com')
    await json<SmsSendResponse>(await sendSms(anaToken), 200)
    const ok = await verifySms(anaToken, await lastCode())
    const smsCookie = ok.headers.getSetCookie().find((c) => c.startsWith('qs_signer_sms='))!.split(';')[0]!
    await json<SignerView>(ok, 200)
    await signWith(anaToken, smsCookie)
    await signWith(await tokenFor('ben@example.com'))
    expect((await json<Envelope>(await api(u, `/api/envelopes/${env.id}`), 200)).status).toBe('completed')

    const [anaMail] = await t.outbox({ kind: 'completed', to: 'ana@example.com' })
    const [benMail] = await t.outbox({ kind: 'completed', to: 'ben@example.com' })
    const [senderMail] = await t.outbox({ kind: 'completed', to: 'dana@example.com' })
    expect(anaMail!.attachments).toEqual([])
    expect(benMail!.attachments).toHaveLength(1)
    expect(senderMail!.attachments).toHaveLength(1)

    // The mailed link is gated by the SMS code like the signing link was: no documents without it.
    const downloadToken = anaMail!.meta.links.download!.split('/sign/')[1]!
    const locked = await json<SignerView>(await signer(downloadToken), 200)
    expect(locked).toMatchObject({ state: 'verification_required', documents: [] })
    expect((await signer(downloadToken, '/completed')).status).toBe(403)
    expect((await json<SignerView>(await signer(downloadToken, '', { cookie: smsCookie }), 200)).state).not.toBe('verification_required')

    // Certificate: SMS code for Ana only.
    const cert = certificateInputs.at(-1)!
    expect(cert.recipients.find((r) => r.email === 'ana@example.com')!.authentication).toEqual(['email_link', 'sms_code'])
    expect(cert.recipients.find((r) => r.email === 'ben@example.com')!.authentication).toEqual(['email_link'])
  })
})

describe('metering and delivery failures', () => {
  it('marks messages beyond the included credits as overage and stops at the hard cap', async () => {
    const u = await setup({ env: { SMS_TEAM_CREDITS_PER_SEAT: '1', SMS_MONTHLY_HARD_CAP: '3' } })
    const { token } = await sentWithSms(u)
    for (let i = 0; i < 3; i++) {
      expect((await sendSms(token)).status).toBe(200)
      t.clock.advance(RESEND_COOLDOWN_MS)
    }
    expect(await json<SmsUsage>(await api(u, '/api/ee/sms/usage'), 200)).toMatchObject({ included: 2, used: 3, overage: 1, hardCap: 3 })
    expect((await json<ApiError>(await sendSms(token), 402)).error).toMatchObject({ code: 'quota_exceeded', details: { key: 'sms_per_month', limit: 3, used: 3 } })
  })

  it('records sms_failed when the provider rejects the message and does not meter it', async () => {
    const failing: SmsSender = {
      name: 'twilio',
      send: async () => {
        throw new Error('provider down')
      },
    }
    const u = await setup({ sender: failing })
    const { env, token } = await sentWithSms(u)
    expect((await json<ApiError>(await sendSms(token), 500)).error.code).toBe('internal')
    const trail = await json<AuditTrail>(await api(u, `/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.find((e) => e.type === 'recipient.sms_failed')!.data).toMatchObject({ reason: 'delivery_failed' })
    expect((await json<SmsUsage>(await api(u, '/api/ee/sms/usage'), 200)).used).toBe(0)
    expect((await json<SignerView>(await signer(token), 200)).verification).toMatchObject({ codeSent: false, sendsLeft: 4 })
  })
})
