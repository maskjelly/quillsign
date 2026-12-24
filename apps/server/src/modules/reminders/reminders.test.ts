import type { ApiError, AuditTrail, Envelope, PutReminderSettingsRequest, ReminderSchedule, SignerView, SubmitSigningResponse } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { json, readyDraft, send, signer, TINY_PNG, tokenFor } from '../envelopes/test-support'
import { sendDueReminders } from './job'
import { DAY_MS, MAX_AUTOMATIC_PER_EMAIL_PER_DAY } from './schedule'

// Automatic reminder schedules (task #24): settings API + the job, driven by the fake clock.

let t: TestApp
let dana: SignedInUser

const T0 = '2026-12-24T10:00:00.000Z'
const at = (days: number) => new Date(new Date(T0).getTime() + days * DAY_MS)

beforeEach(async () => {
  t = await createTestApp({}, { clockStart: T0 })
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const SCHEDULE: PutReminderSettingsRequest = { enabled: true, firstAfterDays: 2, repeatEveryDays: 3, maxReminders: 2 }

async function putReminders(u: SignedInUser, envelopeId: string, body: unknown, status = 200) {
  return json<ReminderSchedule>(await u.request(`/api/envelopes/${envelopeId}/reminders`, { method: 'PUT', json: body }), status)
}
const getReminders = async (u: SignedInUser, envelopeId: string) => json<ReminderSchedule>(await u.request(`/api/envelopes/${envelopeId}/reminders`), 200)

/** Advance the fake clock to `days` after T0 and run the job once. */
async function runAt(days: number) {
  t.clock.set(at(days))
  return sendDueReminders(t.deps)
}

const reminderMails = async (to?: string) => t.outbox({ kind: 'reminder', ...(to ? { to } : {}) })

async function signAs(token: string): Promise<SubmitSigningResponse> {
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
  const view = await json<SignerView>(await signer(t, token), 200)
  const values = view.fields
    .filter((f) => f.mine && (f.kind === 'text' || f.kind === 'checkbox' || f.kind === 'name'))
    .map((f) => ({ fieldId: f.id, value: f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? '') : 'ok' }))
  return json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: { values, signature: { method: 'draw', imagePng: TINY_PNG } } }), 200)
}

async function sentEnvelope(recipients: Parameters<typeof readyDraft>[2], settings: PutReminderSettingsRequest | null = SCHEDULE, opts: { expiryDays?: number } = {}): Promise<Envelope> {
  const { envelope } = await readyDraft(t, dana, recipients, { extraFields: false })
  if (opts.expiryDays) await json(await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { expiryDays: opts.expiryDays } }), 200)
  if (settings) await putReminders(dana, envelope.id, settings)
  return send(dana, envelope.id)
}

const PARALLEL = [
  { name: 'Ana Silva', email: 'ana@example.com', role: 'signer' as const, routingOrder: 1 },
  { name: 'Ben Ito', email: 'ben@example.com', role: 'signer' as const, routingOrder: 1 },
]
const SEQUENTIAL = [
  { name: 'Ana Silva', email: 'ana@example.com', role: 'signer' as const, routingOrder: 1 },
  { name: 'Ben Ito', email: 'ben@example.com', role: 'signer' as const, routingOrder: 2 },
  { name: 'Cy Watts', email: 'cy@example.com', role: 'cc' as const, routingOrder: 1 },
]

describe('reminder settings API', () => {
  it('defaults to off, validates, stores, and is scoped to the envelope owner', async () => {
    const { envelope } = await readyDraft(t, dana, PARALLEL, { extraFields: false })
    const initial = await getReminders(dana, envelope.id)
    expect(initial.settings).toEqual({ enabled: false, firstAfterDays: 3, repeatEveryDays: 3, maxReminders: 3 })
    expect(initial.recipients.map((r) => r.nextReminderAt)).toEqual([null, null])

    const bad = await json<ApiError>(
      await dana.request(`/api/envelopes/${envelope.id}/reminders`, { method: 'PUT', json: { enabled: true, firstAfterDays: 0, repeatEveryDays: 31, maxReminders: 11 } }),
      422,
    )
    expect(bad.error.code).toBe('validation_failed')
    expect((bad.error.details as { path: string }[]).map((d) => d.path).sort()).toEqual(['firstAfterDays', 'maxReminders', 'repeatEveryDays'])
    expect((await dana.request(`/api/envelopes/${envelope.id}/reminders`, { method: 'PUT', json: { enabled: true } })).status).toBe(422)
    expect((await dana.request(`/api/envelopes/${envelope.id}/reminders`, { method: 'PUT', json: { ...SCHEDULE, firstAfterDays: 1.5 } })).status).toBe(422)

    const saved = await putReminders(dana, envelope.id, { ...SCHEDULE, repeatEveryDays: null })
    expect(saved.settings).toEqual({ ...SCHEDULE, repeatEveryDays: null })
    expect((await putReminders(dana, envelope.id, SCHEDULE)).settings).toEqual(SCHEDULE) // upsert

    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect((await eve.request(`/api/envelopes/${envelope.id}/reminders`)).status).toBe(404)
    expect((await eve.request(`/api/envelopes/${envelope.id}/reminders`, { method: 'PUT', json: SCHEDULE })).status).toBe(404)
    expect((await t.request(`/api/envelopes/${envelope.id}/reminders`)).status).toBe(401)
  })

  it('can be changed while sent but not once the envelope is closed', async () => {
    const env = await sentEnvelope(PARALLEL, null)
    const s = await putReminders(dana, env.id, SCHEDULE)
    expect(s.recipients.every((r) => r.nextReminderAt === at(2).toISOString())).toBe(true)
    await json(await dana.request(`/api/envelopes/${env.id}/void`, { method: 'POST', json: { reason: 'Wrong file' } }), 200)
    const err = await json<ApiError>(await dana.request(`/api/envelopes/${env.id}/reminders`, { method: 'PUT', json: SCHEDULE }), 409)
    expect(err.error.code).toBe('invalid_state')
    expect((await getReminders(dana, env.id)).recipients.every((r) => r.nextReminderAt === null)).toBe(true)
  })
})

describe('automatic reminder job', () => {
  it('reminds parallel signers on schedule, up to the maximum, exactly once per due time', async () => {
    const env = await sentEnvelope(PARALLEL)

    expect(await runAt(1.9)).toEqual({ sent: 0, deferred: 0 })
    expect(await runAt(2)).toEqual({ sent: 2, deferred: 0 })
    expect(await sendDueReminders(t.deps)).toEqual({ sent: 0, deferred: 0 }) // same instant: idempotent
    expect((await reminderMails()).map((m) => m.to).sort()).toEqual(['ana@example.com', 'ben@example.com'])

    // The reminder carries a fresh, working link; the original invitation link still works too.
    const reminderToken = await tokenFor(t, 'ana@example.com', 'reminder')
    expect(reminderToken).not.toBe(await tokenFor(t, 'ana@example.com'))
    expect((await signer(t, reminderToken)).status).toBe(200)

    const mid = await getReminders(dana, env.id)
    expect(mid.recipients.map((r) => [r.automaticSent, r.lastRemindedAt, r.nextReminderAt])).toEqual([
      [1, at(2).toISOString(), at(5).toISOString()],
      [1, at(2).toISOString(), at(5).toISOString()],
    ])

    expect(await runAt(4.9)).toEqual({ sent: 0, deferred: 0 })
    expect(await runAt(5)).toEqual({ sent: 2, deferred: 0 })
    expect(await runAt(8)).toEqual({ sent: 0, deferred: 0 }) // maxReminders = 2
    expect(await runAt(20)).toEqual({ sent: 0, deferred: 0 })
    expect(await reminderMails()).toHaveLength(4)
    expect((await getReminders(dana, env.id)).recipients.every((r) => r.automaticSent === 2 && r.nextReminderAt === null)).toBe(true)

    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
    const reminded = trail.events.filter((e) => e.type === 'recipient.reminded')
    expect(reminded).toHaveLength(4)
    expect(reminded[0]!.actor.type).toBe('system')
    expect(reminded.map((e) => e.data.reminderNumber)).toEqual([1, 1, 2, 2])
    expect(reminded.every((e) => e.data.automatic === true)).toBe(true)
    expect(trail.chain.valid).toBe(true)
  })

  it('respects sequential routing: only the signer whose turn it is, timed from their invitation', async () => {
    await sentEnvelope(SEQUENTIAL, { enabled: true, firstAfterDays: 1, repeatEveryDays: null, maxReminders: 5 })

    expect(await runAt(1)).toEqual({ sent: 1, deferred: 0 })
    expect((await reminderMails()).map((m) => m.to)).toEqual(['ana@example.com'])

    t.clock.set(at(1.5))
    await signAs(await tokenFor(t, 'ana@example.com', 'reminder'))
    expect(await t.outbox({ kind: 'sign_request', to: 'ben@example.com' })).toHaveLength(1)

    expect(await runAt(2.4)).toEqual({ sent: 0, deferred: 0 }) // Ben invited at 1.5 → due at 2.5
    expect(await runAt(2.5)).toEqual({ sent: 1, deferred: 0 })
    expect(await runAt(10)).toEqual({ sent: 0, deferred: 0 }) // repeatEveryDays null → once only
    expect((await reminderMails()).map((m) => m.to)).toEqual(['ana@example.com', 'ben@example.com'])
    expect(await reminderMails('cy@example.com')).toHaveLength(0)
  })

  it('a manual reminder pushes the automatic one back', async () => {
    const env = await sentEnvelope(PARALLEL.slice(0, 1))
    t.clock.set(at(1.5))
    await json(await dana.request(`/api/envelopes/${env.id}/recipients/${env.recipients[0]!.id}/remind`, { method: 'POST', json: {} }), 200)

    expect(await runAt(2)).toEqual({ sent: 0, deferred: 0 })
    expect(await runAt(3.5)).toEqual({ sent: 1, deferred: 0 })
    expect(await reminderMails('ana@example.com')).toHaveLength(2)
  })

  it('never reminds on disabled, voided, completed or expired envelopes, nor the sender signing their own', async () => {
    const off = await sentEnvelope(PARALLEL, { ...SCHEDULE, enabled: false })
    const voided = await sentEnvelope(PARALLEL)
    await json(await dana.request(`/api/envelopes/${voided.id}/void`, { method: 'POST', json: { reason: 'Wrong file' } }), 200)
    await sentEnvelope([{ name: 'Dana Okafor', email: 'dana@example.com', role: 'signer', routingOrder: 1 }])
    const done = await sentEnvelope([{ name: 'Fay Lin', email: 'fay@example.com', role: 'signer', routingOrder: 1 }])
    await signAs(await tokenFor(t, 'fay@example.com'))

    expect(await runAt(3)).toEqual({ sent: 0, deferred: 0 })
    expect(await reminderMails()).toHaveLength(0)
    expect((await getReminders(dana, off.id)).recipients.every((r) => r.nextReminderAt === null)).toBe(true)
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${done.id}`), 200)).status).toBe('completed')
  })

  it('stops at expiry and plans nothing past it', async () => {
    const env = await sentEnvelope(PARALLEL.slice(0, 1), { enabled: true, firstAfterDays: 2, repeatEveryDays: 2, maxReminders: 10 }, { expiryDays: 3 })
    expect(await runAt(2)).toEqual({ sent: 1, deferred: 0 })
    expect((await getReminders(dana, env.id)).recipients[0]!.nextReminderAt).toBeNull() // day 4 is past expiry (day 3)
    expect(await runAt(4)).toEqual({ sent: 0, deferred: 0 })
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${env.id}`), 200)).status).toBe('expired')
    expect(await reminderMails()).toHaveLength(1)
  })

  it('caps automatic reminders per email address per day across envelopes', async () => {
    const once = { enabled: true, firstAfterDays: 1, repeatEveryDays: null, maxReminders: 1 }
    const count = MAX_AUTOMATIC_PER_EMAIL_PER_DAY + 1
    for (let i = 0; i < count; i++) await sentEnvelope(PARALLEL.slice(0, 1), once)

    expect(await runAt(1)).toEqual({ sent: MAX_AUTOMATIC_PER_EMAIL_PER_DAY, deferred: 1 })
    expect(await runAt(1.5)).toEqual({ sent: 0, deferred: 1 })
    expect(await runAt(2.01)).toEqual({ sent: 1, deferred: 0 })
    expect(await reminderMails('ana@example.com')).toHaveLength(count)
  })
})
