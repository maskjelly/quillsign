import type { ApiError, AuditTrail, Envelope, EnvelopeSummary, Paginated, Recipient, SignerView } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { readFixture } from '@quillsign/core/fonts-node'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AuthContext, Deps } from '../../platform/context'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, seedUser, type TestApp } from '../../testing/index'
import { NO_REQUEST } from '../audit/service'
import { setOverride } from '../entitlements/service'
import { files } from '../files/schema'
import { consents } from '../signing/schema'
import { addDocument, deleteDocument, inspectPdf, updateDocument } from './documents'
import { countPdfObjects, MAX_PDF_OBJECTS } from './pdf-inspect'
import { DEFAULT_INSPECT_LIMITS, PdfInspectPool } from './pdf-inspect-pool'
import { putFields } from './fields'
import { getEnvelopeRow, loadAggregate } from './load'
import { correctRecipient, putRecipients, remindRecipient } from './recipients'
import { documents, envelopes, recipients } from './schema'
import { sendEnvelope } from './service'
import { createDraft, json, readyDraft, send, signer, TINY_PNG, tokenFor, upload, uploadFixture, verifyEmail } from './test-support'

// Regression tests for the envelope review findings: draft edits vs send (#63/#81), correction vs signing (#64),
// reminders (#70/#96), list deadlines (#73), document cap (#74), sign-link authority (#80), send authority (#95).
//
// Races are made deterministic with `interleave`: the service call under test does its pre-transaction checks,
// then, right before its write transaction opens, the competing request runs to completion through the API
// (as if it committed first on another connection or process).

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

function interleave(deps: Deps, competing: () => Promise<unknown>): Deps {
  let fired = false
  const db = new Proxy(deps.db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown
      if (prop !== 'transaction' || typeof value !== 'function') return value
      return async (...args: unknown[]) => {
        if (!fired) {
          fired = true
          await competing()
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { ...deps, db }
}

function authOf(u: SignedInUser): AuthContext {
  return {
    userId: u.user.id, email: u.user.email, name: u.user.name, isInstanceAdmin: false, sessionId: 'test-session',
    csrfToken: null, apiKeyId: null, workspaceId: u.workspaceId, role: 'owner',
  }
}

const consent = (token: string) => signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } })

async function signAs(token: string): Promise<void> {
  await json<SignerView>(await consent(token), 200)
  const view = await json<SignerView>(await signer(t, token), 200)
  const values = view.fields
    .filter((f) => f.mine && (f.kind === 'text' || f.kind === 'checkbox' || f.kind === 'name'))
    .map((f) => ({ fieldId: f.id, value: f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? '') : 'ok' }))
  await json(await signer(t, token, '/submit', { json: { values, signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'UTC' } }), 200)
}

async function twoSigners() {
  const { envelope, doc } = await readyDraft(t, dana, [
    { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
    { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
  ])
  return { envelope, doc }
}

async function sentWith(signers: { name: string; email: string }[]) {
  const { envelope } = await readyDraft(t, dana, signers.map((s) => ({ ...s, role: 'signer' as const, routingOrder: 1 })))
  const sent = await send(dana, envelope.id)
  const byEmail = (email: string) => sent.recipients.find((r) => r.email === email)!
  return { sent, byEmail }
}

const remindReq = (envId: string, rid: string) => dana.request(`/api/envelopes/${envId}/recipients/${rid}/remind`, { method: 'POST', json: {} })
const correctReq = (envId: string, rid: string, body: object) => dana.request(`/api/envelopes/${envId}/recipients/${rid}`, { method: 'PATCH', json: body })

describe('#63 draft edits that lose the race to send', () => {
  it('recipient, field and document edits fail and leave the frozen envelope intact', async () => {
    const { envelope, doc } = await twoSigners()
    const draft = await getEnvelopeRow(t.deps.db, envelope.id)
    const frozen = async () => {
      const agg = await loadAggregate(t.deps.db, envelope.id)
      return { recipients: agg.recipients.map((r) => r.email), fields: agg.fields.length, documents: agg.documents.map((d) => d.id) }
    }

    // Each edit starts against the draft row; send commits before the edit's transaction.
    const sendFirst = interleave(t.deps, () => send(dana, envelope.id))
    await expect(putRecipients(sendFirst, draft, { recipients: [{ name: 'Mallory', email: 'mallory@example.com', role: 'signer', routingOrder: 1 }] }))
      .rejects.toMatchObject({ code: 'invalid_state' })
    const atSend = await frozen()
    expect(atSend.recipients).toEqual(['ana@example.com', 'ben@example.com'])

    await expect(putFields(t.deps, draft, { fields: [] })).rejects.toMatchObject({ code: 'invalid_state' })
    await expect(updateDocument(t.deps, draft, doc.id, { filename: 'other.pdf' })).rejects.toMatchObject({ code: 'invalid_state' })
    await expect(deleteDocument(t.deps, draft, doc.id)).rejects.toMatchObject({ code: 'invalid_state' })
    expect(await frozen()).toEqual(atSend)
    expect(atSend.fields).toBeGreaterThan(0)
    // The sent document's blob survives and still matches the hash in the envelope.sent event.
    const download = await dana.request(`/api/envelopes/${envelope.id}/documents/${doc.id}/file`)
    expect(download.status).toBe(200)
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    const sentEvent = trail.events.find((e) => e.type === 'envelope.sent')!
    expect((sentEvent.data as { documents: { id: string }[] }).documents.map((d) => d.id)).toEqual(atSend.documents)
  })

  it('each draft edit re-checks the status inside its own transaction', async () => {
    for (const edit of ['fields', 'rename', 'delete'] as const) {
      const { envelope, doc } = await twoSigners()
      const draft = await getEnvelopeRow(t.deps.db, envelope.id)
      const deps = interleave(t.deps, () => send(dana, envelope.id))
      const run =
        edit === 'fields' ? putFields(deps, draft, { fields: [] })
        : edit === 'rename' ? updateDocument(deps, draft, doc.id, { filename: 'renamed.pdf' })
        : deleteDocument(deps, draft, doc.id)
      await expect(run, edit).rejects.toMatchObject({ code: 'invalid_state' })
      const agg = await loadAggregate(t.deps.db, envelope.id)
      expect(agg.envelope.status).toBe('sent')
      expect(agg.documents.map((d) => [d.id, d.filename]), edit).toEqual([[doc.id, doc.filename]])
      expect(agg.fields.length, edit).toBeGreaterThan(0)
      expect((await dana.request(`/api/envelopes/${envelope.id}/documents/${doc.id}/file`)).status, edit).toBe(200)
    }
  })

  it('an upload that loses the race to send is rejected and its staged file removed', async () => {
    const { envelope } = await twoSigners()
    const draft = await getEnvelopeRow(t.deps.db, envelope.id)
    const filesBefore = (await t.deps.db.select().from(files)).length
    const pdf = await readFixture('simple')
    const deps = interleave(t.deps, () => send(dana, envelope.id))
    await expect(addDocument(deps, draft, new File([new Uint8Array(pdf)], 'late.pdf', { type: 'application/pdf' }))).rejects.toMatchObject({ code: 'invalid_state' })
    expect((await t.deps.db.select().from(files)).length).toBe(filesBefore)
    expect(await t.deps.db.select().from(documents).where(eq(documents.envelopeId, envelope.id))).toHaveLength(1)
  })
})

describe('#74 document cap', () => {
  it('two uploads competing for the last slot: one wins, the loser leaves no file behind', async () => {
    const env = await createDraft(dana)
    for (let i = 0; i < 19; i++) await uploadFixture(t, dana, env.id)
    const draft = await getEnvelopeRow(t.deps.db, env.id)
    const filesBefore = (await t.deps.db.select().from(files)).length
    const pdf = await readFixture('simple')

    // Both pass the pre-transaction count (19); the competing upload commits the 20th first.
    let competitor: Response | undefined
    const deps = interleave(t.deps, async () => {
      competitor = await upload(t, dana, env.id, pdf, 'winner.pdf')
    })
    await expect(addDocument(deps, draft, new File([new Uint8Array(pdf)], 'loser.pdf', { type: 'application/pdf' })))
      .rejects.toMatchObject({ code: 'validation_failed' })
    expect(competitor?.status).toBe(201)
    const docs = await t.deps.db.select().from(documents).where(eq(documents.envelopeId, env.id))
    expect(docs).toHaveLength(20)
    expect(docs.map((d) => d.filename)).not.toContain('loser.pdf')
    expect((await t.deps.db.select().from(files)).length).toBe(filesBefore + 1)

    // Truly parallel requests at the cap: never more than 20.
    const more = await Promise.all([upload(t, dana, env.id, pdf), upload(t, dana, env.id, pdf)])
    expect(more.map((r) => r.status)).toEqual([422, 422])
    expect(await t.deps.db.select().from(documents).where(eq(documents.envelopeId, env.id))).toHaveLength(20)
  })
})

describe('#64 correction overlapping the signer', () => {
  it('a signature that commits first wins: no identity change, consent and signature intact', async () => {
    const { sent, byEmail } = await sentWith([{ name: 'Ana', email: 'ana@example.com' }, { name: 'Ben', email: 'ben@example.com' }])
    const ana = byEmail('ana@example.com')
    const anaToken = await tokenFor(t, 'ana@example.com')
    const row = await getEnvelopeRow(t.deps.db, sent.id)
    const deps = interleave(t.deps, () => signAs(anaToken))
    await expect(correctRecipient(deps, authOf(dana), NO_REQUEST, row, ana.id, { email: 'attacker@example.com', name: 'Someone Else' }))
      .rejects.toMatchObject({ code: 'invalid_state' })
    const [after] = await t.deps.db.select().from(recipients).where(eq(recipients.id, ana.id))
    expect(after).toMatchObject({ status: 'signed', email: 'ana@example.com', name: 'Ana' })
    expect(await t.deps.db.select().from(consents).where(eq(consents.recipientId, ana.id))).toHaveLength(1)
    expect(await t.outbox({ kind: 'corrected' })).toEqual([])
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${sent.id}/audit`), 200)
    expect(trail.events.some((e) => e.type === 'recipient.corrected')).toBe(false)
  })

  it('a consented recipient cannot be corrected and their consent is never deleted', async () => {
    const { sent, byEmail } = await sentWith([{ name: 'Ana', email: 'ana@example.com' }])
    const ana = byEmail('ana@example.com')
    const anaToken = await tokenFor(t, 'ana@example.com')
    const row = await getEnvelopeRow(t.deps.db, sent.id)
    // Consent lands between the correction's pre-checks and its transaction.
    const deps = interleave(t.deps, async () => json(await consent(anaToken), 200))
    await expect(correctRecipient(deps, authOf(dana), NO_REQUEST, row, ana.id, { email: 'other@example.com' })).rejects.toMatchObject({ code: 'invalid_state' })
    // And through the API afterwards.
    const res = await json<ApiError>(await correctReq(sent.id, ana.id, { email: 'other@example.com' }), 409)
    expect(res.error.code).toBe('invalid_state')
    expect(await t.deps.db.select().from(consents).where(eq(consents.recipientId, ana.id))).toHaveLength(1)
    expect((await signer(t, anaToken)).status).toBe(200) // their link still works
  })

  it('a void that commits first stops the correction', async () => {
    const { sent, byEmail } = await sentWith([{ name: 'Ana', email: 'ana@example.com' }])
    const row = await getEnvelopeRow(t.deps.db, sent.id)
    const deps = interleave(t.deps, async () => json(await dana.request(`/api/envelopes/${sent.id}/void`, { method: 'POST', json: { reason: 'Wrong file' } }), 200))
    await expect(correctRecipient(deps, authOf(dana), NO_REQUEST, row, byEmail('ana@example.com').id, { email: 'x@example.com' }))
      .rejects.toMatchObject({ code: 'invalid_state' })
    expect(await t.outbox({ kind: 'corrected' })).toEqual([])
  })
})

describe('#70 reminders', () => {
  it('two overlapping reminders send exactly one mail', async () => {
    const { sent, byEmail } = await sentWith([{ name: 'Ana', email: 'ana@example.com' }])
    const ana = byEmail('ana@example.com')
    const row = await getEnvelopeRow(t.deps.db, sent.id)
    let first: Response | undefined
    const deps = interleave(t.deps, async () => {
      first = await remindReq(sent.id, ana.id)
    })
    await expect(remindRecipient(deps, authOf(dana), NO_REQUEST, row, ana.id)).rejects.toMatchObject({ code: 'rate_limited' })
    expect(first?.status).toBe(200)
    expect(await t.outbox({ kind: 'reminder' })).toHaveLength(1)

    // Truly parallel requests: one 200, one 429.
    t.clock.advance(61 * 60 * 1000)
    const both = await Promise.all([remindReq(sent.id, ana.id), remindReq(sent.id, ana.id)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 429])
    expect(await t.outbox({ kind: 'reminder' })).toHaveLength(2)
  })

  it('never reminds once the envelope completed or was voided first', async () => {
    const one = await sentWith([{ name: 'Ana', email: 'ana@example.com' }])
    const ana = one.byEmail('ana@example.com')
    const anaToken = await tokenFor(t, 'ana@example.com')
    const row = await getEnvelopeRow(t.deps.db, one.sent.id)
    const completeFirst = interleave(t.deps, () => signAs(anaToken))
    await expect(remindRecipient(completeFirst, authOf(dana), NO_REQUEST, row, ana.id)).rejects.toMatchObject({ code: 'invalid_state' })

    const two = await sentWith([{ name: 'Ben', email: 'ben@example.com' }])
    const row2 = await getEnvelopeRow(t.deps.db, two.sent.id)
    const voidFirst = interleave(t.deps, async () => json(await dana.request(`/api/envelopes/${two.sent.id}/void`, { method: 'POST', json: { reason: 'Changed terms' } }), 200))
    await expect(remindRecipient(voidFirst, authOf(dana), NO_REQUEST, row2, two.byEmail('ben@example.com').id)).rejects.toMatchObject({ code: 'invalid_state' })

    expect(await t.outbox({ kind: 'reminder' })).toEqual([])
  })

  it('never reminds after the deadline, even before the expiry job ran', async () => {
    const { sent, byEmail } = await sentWith([{ name: 'Ana', email: 'ana@example.com' }])
    const row = await getEnvelopeRow(t.deps.db, sent.id)
    t.clock.set(new Date(row.expiresAt!.getTime() + 1000))
    await expect(remindRecipient(t.deps, authOf(dana), NO_REQUEST, row, byEmail('ana@example.com').id)).rejects.toMatchObject({ code: 'invalid_state' })
    expect(await t.outbox({ kind: 'reminder' })).toEqual([])
  })
})

describe('#96 invitation delivery budget', () => {
  it('a correction re-invite shares the per-recipient hour with reminders', async () => {
    const { sent, byEmail } = await sentWith([{ name: 'Ana', email: 'ana@example.com' }])
    const ana = byEmail('ana@example.com')
    await json<Recipient>(await remindReq(sent.id, ana.id), 200)
    const blocked = await correctReq(sent.id, ana.id, { email: 'ana.silva@example.com' })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    // Refused corrections change nothing: same address, old reminder link still valid.
    const [unchanged] = await t.deps.db.select().from(recipients).where(eq(recipients.id, ana.id))
    expect(unchanged!.email).toBe('ana@example.com')
    expect((await signer(t, await tokenFor(t, 'ana@example.com', 'reminder'))).status).toBe(200)

    t.clock.advance(61 * 60 * 1000)
    await json<Envelope>(await correctReq(sent.id, ana.id, { email: 'ana.silva@example.com' }), 200)
    expect((await correctReq(sent.id, ana.id, { email: 'ana.s@example.com' })).status).toBe(429)
    expect((await remindReq(sent.id, ana.id)).status).toBe(429)
    expect(await t.outbox({ kind: 'corrected' })).toHaveLength(1)
  })

  it('caps each sender at 60 hand-triggered invitation requests an hour', async () => {
    const limited = await createTestApp({ rateLimit: true })
    try {
      const u = await signupAndLogin(limited, { email: 'rita@example.com' })
      const { envelope } = await readyDraft(limited, u, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
      const sentEnv = await send(u, envelope.id)
      const rid = sentEnv.recipients[0]!.id
      const codes: string[] = []
      for (let i = 0; i < 61; i++) {
        const res = await u.request(`/api/envelopes/${envelope.id}/recipients/${rid}/remind`, { method: 'POST', json: {} })
        codes.push(res.status === 200 ? 'ok' : ((await res.json()) as ApiError).error.message)
      }
      expect(codes[0]).toBe('ok')
      expect(codes[1]).toMatch(/less than an hour ago/)
      expect(codes[60]).toMatch(/Too many requests/)
    } finally {
      await limited.close()
    }
  })
})

describe('#73 lists past the deadline', () => {
  it('treats overdue envelopes as expired in every view, consistently with the detail view', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Dana Okafor', email: 'dana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Zed', email: 'zed@example.com', role: 'signer', routingOrder: 1 },
    ])
    await json(await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { expiryDays: 1 } }), 200) // keeps the session alive
    const sent = await send(dana, envelope.id)
    const list = async (view: string) => (await json<Paginated<EnvelopeSummary>>(await dana.request(`/api/envelopes?view=${view}`), 200)).items
    expect((await list('action_required')).map((e) => e.id)).toEqual([sent.id])

    t.clock.set(new Date(new Date(sent.expiresAt!).getTime() + 60_000)) // the expiry job never runs in tests
    expect(await list('action_required')).toEqual([])
    expect(await list('waiting')).toEqual([])
    const closed = await list('closed')
    expect(closed.map((e) => [e.id, e.status, e.actionRequired])).toEqual([[sent.id, 'expired', false]])
    expect((await list('all')).find((e) => e.id === sent.id)?.status).toBe('expired')

    const detail = await json<Envelope>(await dana.request(`/api/envelopes/${sent.id}`), 200)
    expect(detail.status).toBe('expired')
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${sent.id}/audit`), 200)
    expect(trail.events.filter((e) => e.type === 'envelope.expired')).toHaveLength(1)
    expect(await t.outbox({ kind: 'expired' })).toHaveLength(1)
  })

  it('also expires overdue rows beyond the up-front batch as they are listed', async () => {
    const now = t.clock()
    const expiresAt = new Date(now.getTime() + 60_000)
    const ids = Array.from({ length: 55 }, (_, i) => `env_overdue${String(i).padStart(2, '0')}`)
    await t.deps.db.insert(envelopes).values(ids.map((id, i) => ({
      id, workspaceId: dana.workspaceId, createdBy: dana.user.id, title: `Overdue ${i}`, status: 'sent' as const, expiryDays: 1,
      sentAt: now, expiresAt, createdAt: now, updatedAt: new Date(now.getTime() + i),
    })))
    // Each still has a signer to sign (an envelope whose signers all signed in time is owed completion, #65).
    await t.deps.db.insert(recipients).values(ids.map((id) => ({
      id: `rcp_${id.slice(4)}`, envelopeId: id, name: 'Ana', email: 'ana@example.com', role: 'signer' as const, routingOrder: 1,
      position: 0, colorIndex: 0, status: 'sent' as const, createdAt: now, updatedAt: now,
    })))
    t.clock.set(new Date(expiresAt.getTime() + 1000))
    expect((await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?view=waiting&limit=100'), 200)).items).toEqual([])
    const statuses = await t.deps.db.select({ status: envelopes.status }).from(envelopes).where(eq(envelopes.workspaceId, dana.workspaceId))
    expect(statuses.filter((r) => r.status !== 'expired')).toEqual([])
    const closed = (await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?view=closed&limit=100'), 200)).items
    expect(closed).toHaveLength(55)
  })
})

describe('#80 sign now', () => {
  async function danaSigns() {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Dana Okafor', email: 'dana@example.com', role: 'signer', routingOrder: 1 }])
    return send(dana, envelope.id)
  }
  const signLink = (envId: string, headers?: Record<string, string>) =>
    headers
      ? t.request(`/api/envelopes/${envId}/sign-link`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' })
      : dana.request(`/api/envelopes/${envId}/sign-link`, { method: 'POST', json: {} })

  it('requires a verified account email', async () => {
    const env = await danaSigns()
    const res = await json<ApiError>(await signLink(env.id), 403)
    expect(res.error.message).toMatch(/invitation email/)
    await verifyEmail(t, dana.user.id)
    await json<{ url: string }>(await signLink(env.id), 200)
  })

  it('refuses workspace viewers even when their (verified) email matches the signer', async () => {
    const viewer = await seedUser(t.deps, { email: 'vic@example.com', name: 'Vic', role: 'viewer', workspaceId: dana.workspaceId })
    await verifyEmail(t, viewer.userId)
    const { envelope } = await readyDraft(t, dana, [{ name: 'Vic', email: 'vic@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    const res = await json<ApiError>(await signLink(envelope.id, viewer.headers()), 403)
    expect(res.error.code).toBe('forbidden')
  })

  it('refuses API keys unless the workspace has embedded signing', async () => {
    const env = await danaSigns()
    await verifyEmail(t, dana.user.id)
    const created = await json<{ secret: string }>(await dana.request('/api/api-keys', { method: 'POST', json: { name: 'CI' } }), 201)
    const bearer = { authorization: `Bearer ${created.secret}` }
    await setOverride(t.deps, dana.workspaceId, 'embedded_signing', false)
    expect((await signLink(env.id, bearer)).status).toBe(403)
    await setOverride(t.deps, dana.workspaceId, 'embedded_signing', true)
    expect((await signLink(env.id, bearer)).status).toBe(200)
  })
})

describe('#95 send authority', () => {
  it('cloud: an unverified member cannot send a verified colleague\'s draft', async () => {
    const cloud = await createTestApp({ mode: 'cloud' })
    // A team set to 'edit_all' (ee hook); without the hook members are own-only (#208).
    cloud.deps.hooks.envelopeAccess = async () => ({ seeAll: true, editAll: true })
    try {
      const owner = await signupAndLogin(cloud, { email: 'olga@example.com', name: 'Olga' })
      await verifyEmail(cloud, owner.user.id)
      const { envelope } = await readyDraft(cloud, owner, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
      const mallory = await seedUser(cloud.deps, { email: 'mallory@example.com', name: 'Mallory', role: 'member', workspaceId: owner.workspaceId })
      const row = await getEnvelopeRow(cloud.deps.db, envelope.id)
      const auth: AuthContext = {
        userId: mallory.userId, email: mallory.email, name: 'Mallory', isInstanceAdmin: false, sessionId: 'x', csrfToken: null,
        apiKeyId: null, workspaceId: owner.workspaceId, role: 'member',
      }
      // The contract error (#123): 422 send_blocked with an email_not_verified problem, judged on the caller.
      await expect(sendEnvelope(cloud.deps, auth, NO_REQUEST, row, {})).rejects.toMatchObject({ code: 'send_blocked', details: [{ code: 'email_not_verified' }] })
      const res = await json<ApiError>(
        await cloud.request(`/api/envelopes/${envelope.id}/send`, { method: 'POST', headers: { ...mallory.headers(), 'content-type': 'application/json' }, body: '{}' }),
        422,
      )
      expect(res.error.code).toBe('send_blocked')
      expect(res.error.details).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'email_not_verified' })]))
      expect((await getEnvelopeRow(cloud.deps.db, envelope.id)).status).toBe('draft')
      // The verified creator can.
      await send(owner, envelope.id)
    } finally {
      await cloud.close()
    }
  })
})

describe('#85 bounded PDF inspection', () => {
  it('parses uploads off the request thread with structural limits, a heap cap and a deadline', async () => {
    const pdf = await readFixture('simple')
    // Normal files go through the worker pool and keep their geometry.
    expect(await inspectPdf(pdf)).toEqual([expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) })])
    // Structural limit before the full parse: more declared objects than the cap.
    const bloated = new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n<< /Type /ObjStm /N ${MAX_PDF_OBJECTS + 1} /First 0 >>\nendobj\n%%EOF`)
    expect(countPdfObjects(bloated)).toBeGreaterThan(MAX_PDF_OBJECTS)
    await expect(inspectPdf(bloated)).rejects.toMatchObject({ code: 'pdf_invalid', message: 'This PDF is too complex to process.' })
    // Garbage after the header is a clean 422, and the pool keeps serving.
    await expect(inspectPdf(new TextEncoder().encode('%PDF-1.7\nnot really a pdf'))).rejects.toMatchObject({ code: 'pdf_invalid' })
    expect(await inspectPdf(pdf)).toHaveLength(1)
  })

  it('a file that blows the deadline gets a retryable 429 (never pdf_invalid) and its worker is replaced', async () => {
    const pool = new PdfInspectPool({ ...DEFAULT_INSPECT_LIMITS, deadlineMs: 1 })
    try {
      const pdf = await readFixture('simple')
      // A timeout is load, not proof the file is bad: not 422 pdf_invalid (worker startup is never counted).
      await expect(pool.inspect(pdf)).rejects.toMatchObject({ code: 'rate_limited', status: 429, headers: { 'Retry-After': '5' } })
    } finally {
      await pool.close()
    }
    const roomy = new PdfInspectPool()
    try {
      expect(await roomy.inspect(await readFixture('simple'))).toHaveLength(1)
    } finally {
      await roomy.close()
    }
  })

  it('caps the envelope aggregate as well as the document count', async () => {
    const small = await createTestApp({ maxUploadBytes: 4096 })
    try {
      const u = await signupAndLogin(small, { email: 'sam@example.com' })
      const env = await createDraft(u)
      const pdf = await readFixture('simple')
      expect(pdf.byteLength).toBeLessThan(4096)
      const results: number[] = []
      for (let i = 0; i < 6; i++) results.push((await upload(small, u, env.id, pdf)).status)
      // 4 x the per-upload limit in total: the upload that would cross it is refused.
      const fits = Math.floor((4 * 4096) / pdf.byteLength)
      expect(results.filter((s) => s === 201)).toHaveLength(Math.min(6, fits))
      expect(results.slice(fits)).toEqual(results.slice(fits).map(() => 422))
    } finally {
      await small.close()
    }
  })
})
