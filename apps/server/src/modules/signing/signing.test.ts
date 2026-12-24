import type { ApiError, AuditTrail, Envelope, SignerView, SubmitSigningResponse, VerifyResult } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { sha256Hex } from '@quillsign/core'
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { retryPendingCompletions } from '../completion/jobs'
import { json, readyDraft, send, signer, TINY_PNG, tokenFor } from '../envelopes/test-support'

// Signer API (ARCHITECTURE §5, §10.5) and the full lifecycle through completion (§6.5) and verify (§10.6).

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const consent = (token: string) => signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } })

function submitBody(view: SignerView, extra: Record<string, string> = {}) {
  const values = view.fields
    .filter((f) => f.mine && (f.kind === 'text' || f.kind === 'checkbox' || f.kind === 'name'))
    .map((f) => ({ fieldId: f.id, value: extra[f.kind] ?? (f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? '') : 'Ναι, συμφωνώ') }))
  return { values, signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'America/New_York' }
}

async function signAs(token: string): Promise<SubmitSigningResponse> {
  await json<SignerView>(await consent(token), 200)
  const view = await json<SignerView>(await signer(t, token), 200)
  return json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: submitBody(view) }), 200)
}

describe('two-signer sequential envelope, end to end', () => {
  it('views, consents, signs in turn, completes with stamped PDF + certificate, emails everyone, verifies', async () => {
    const { envelope, doc } = await readyDraft(t, dana, [
      { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 2 },
      { name: 'Cy Watts', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
    ])
    await send(dana, envelope.id)
    const anaToken = await tokenFor(t, 'ana@example.com')

    // First view: consent required, documents + only-mine prefill, viewed recorded.
    const res = await signer(t, anaToken)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    const v1 = await json<SignerView>(res, 200)
    expect(v1.state).toBe('consent_required')
    expect(v1.recipient).toMatchObject({ name: 'Ana Silva', status: 'viewed', consentedAt: null })
    expect(v1.sender).toEqual({ name: 'Dana Okafor', email: 'dana@example.com' })
    expect(v1.disclosure.version).toBe(CONSENT_DISCLOSURE.version)
    expect(v1.disclosure.bodyMarkdown).toContain('Dana Okafor')
    expect(v1.documents.map((d) => d.id)).toEqual([doc.id])
    const mine = v1.fields.filter((f) => f.mine)
    expect(mine.map((f) => f.kind).sort()).toEqual(['checkbox', 'date_signed', 'name', 'signature', 'text'])
    expect(mine.find((f) => f.kind === 'name')!.prefill).toBe('Ana Silva')
    expect(v1.fields.filter((f) => !f.mine).every((f) => f.recipientName === 'Ben Ito' && f.value === null)).toBe(true)
    expect(JSON.stringify(v1)).not.toContain('ben@example.com')

    // Document bytes for the signer.
    const pdf = await signer(t, anaToken, `/documents/${doc.id}`)
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')

    // Submit before consent -> 409; consent; bad submits -> 422.
    const early = await json<ApiError>(await signer(t, anaToken, '/submit', { json: submitBody(v1) }), 409)
    expect(early.error.message).toMatch(/Consent required/)
    const v2 = await json<SignerView>(await consent(anaToken), 200)
    expect(v2.state).toBe('ready')
    expect(v2.recipient.consentedAt).not.toBeNull()
    const noMark = await json<ApiError>(await signer(t, anaToken, '/submit', { json: { ...submitBody(v2), signature: undefined } }), 422)
    expect(noMark.error.code).toBe('validation_failed')
    const foreign = v2.fields.find((f) => !f.mine)!
    const notMine = await signer(t, anaToken, '/submit', { json: { ...submitBody(v2), values: [{ fieldId: foreign.id, value: 'x' }] } })
    expect(notMine.status).toBe(422)

    const s1 = await json<SubmitSigningResponse>(await signer(t, anaToken, '/submit', { json: submitBody(v2) }), 200)
    expect(s1).toMatchObject({ recipientStatus: 'signed', envelopeStatus: 'sent', view: { state: 'signed' } })
    expect((await signer(t, anaToken, '/submit', { json: submitBody(v2) })).status).toBe(409)

    // Ben is invited now with a "your turn" mail; he sees Ana's filled values and signature image.
    const benMail = (await t.outbox({ kind: 'sign_request', to: 'ben@example.com' }))[0]!
    expect(benMail.subject).toBe('It\'s your turn to sign "Lease agreement"')
    const benToken = await tokenFor(t, 'ben@example.com')
    const vb = await json<SignerView>(await signer(t, benToken), 200)
    const anaFields = vb.fields.filter((f) => !f.mine)
    expect(anaFields.find((f) => f.kind === 'signature')!.imageDataUrl).toMatch(/^data:image\/png;base64,/)
    expect(anaFields.find((f) => f.kind === 'date_signed')!.value).toBe('December 24, 2026')
    expect(anaFields.find((f) => f.kind === 'text')!.value).toBe('Ναι, συμφωνώ')

    t.clock.advance(60_000)
    const s2 = await signAs(benToken)
    expect(s2.envelopeStatus).toBe('completed')
    expect(s2.view.state).toBe('envelope_completed')
    expect(s2.view.downloads).toEqual({ completed: true, certificate: true })

    // Sender view: completed with hash; completed PDF = 1 stamped page + certificate pages.
    const done = await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)
    expect(done.status).toBe('completed')
    expect(done.completedAt).toBe('2026-12-24T10:01:00.000Z')
    expect(done.fields.find((f) => f.kind === 'email')).toBeUndefined()
    expect(done.signatures).toHaveLength(2)
    const completed = await dana.request(`/api/envelopes/${envelope.id}/completed`)
    expect(completed.status).toBe(200)
    expect(completed.headers.get('content-disposition')).toContain('Lease agreement (signed).pdf')
    const completedBytes = new Uint8Array(await completed.arrayBuffer())
    expect(await sha256Hex(completedBytes)).toBe(done.completedSha256)
    const completedPdf = await PDFDocument.load(completedBytes, { updateMetadata: false })
    expect(completedPdf.getPageCount()).toBeGreaterThan(1)
    expect(completedPdf.getProducer()).toMatch(/^Quillsign\b/)
    const cert = new Uint8Array(await (await dana.request(`/api/envelopes/${envelope.id}/certificate`)).arrayBuffer())
    expect((await PDFDocument.load(cert)).getPageCount()).toBeGreaterThanOrEqual(1)

    // Completion mail to sender + both signers + cc, each recipient with their own download link.
    const completedMails = await t.outbox({ kind: 'completed' })
    expect(completedMails.map((m) => m.to).sort()).toEqual(['ana@example.com', 'ben@example.com', 'cy@example.com', 'dana@example.com'])
    expect(completedMails.every((m) => m.attachments.length === 1 && m.attachments[0]!.contentType === 'application/pdf')).toBe(true)
    const cyToken = await tokenFor(t, 'cy@example.com', 'completed')
    const cyView = await json<SignerView>(await signer(t, cyToken), 200)
    expect(cyView).toMatchObject({ state: 'envelope_completed', downloads: { completed: true, certificate: true } })
    const cyPdf = await signer(t, cyToken, '/completed')
    expect(await sha256Hex(new Uint8Array(await cyPdf.arrayBuffer()))).toBe(done.completedSha256)
    // Originals are no longer served on signer links after completion.
    expect((await signer(t, anaToken, `/documents/${doc.id}`)).status).toBe(410)

    // Audit: full chain, valid, every step present.
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    expect(trail.chain.valid).toBe(true)
    const types = trail.events.map((e) => e.type)
    expect(types.slice(0, 3)).toEqual(['envelope.created', 'envelope.sent', 'recipient.invited'])
    for (const type of ['recipient.viewed', 'recipient.consented', 'recipient.signed', 'envelope.completed', 'document.downloaded'] as const) {
      expect(types).toContain(type)
    }
    const signed = trail.events.find((e) => e.type === 'recipient.signed')!
    expect(signed.actor).toMatchObject({ type: 'recipient', label: 'Ana Silva <ana@example.com>' })
    expect(signed.data).toMatchObject({ timeZone: 'America/New_York' })
    const consented = trail.events.find((e) => e.type === 'recipient.consented')!
    expect(consented.data).toMatchObject({ disclosureVersion: CONSENT_DISCLOSURE.version, disclosureSha256: CONSENT_DISCLOSURE.sha256 })
    expect(trail.events.find((e) => e.type === 'envelope.completed')!.data).toMatchObject({ completedSha256: done.completedSha256 })

    // Public verification by hash only.
    const verify = (sha256: string) => t.request('/api/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sha256 }) })
    expect(await json<VerifyResult>(await verify(done.completedSha256!), 200)).toMatchObject({ match: 'completed', envelopeId: envelope.id, title: 'Lease agreement', status: 'completed' })
    expect(await json<VerifyResult>(await verify(doc.sha256.toUpperCase()), 200)).toMatchObject({ match: 'original', envelopeId: envelope.id })
    expect(await json<VerifyResult>(await verify(await sha256Hex(cert)), 200)).toMatchObject({ match: 'certificate' })
    expect(await json<VerifyResult>(await verify('0'.repeat(64)), 200)).toEqual({ match: 'none' })
    expect((await verify('nothex')).status).toBe(422)
  })
})

describe('signer rules', () => {
  it('rejects unknown and malformed tokens identically', async () => {
    for (const token of ['x'.repeat(43), 'short', 'a/b']) {
      const res = await signer(t, encodeURIComponent(token))
      expect([404]).toContain(res.status)
    }
    const body = await json<ApiError>(await signer(t, 'A'.repeat(43)), 404)
    expect(body.error.code).toBe('token_invalid')
  })

  it('requires same-origin on signer POSTs', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const res = await t.request(`/api/sign/${token}/consent`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }),
    })
    expect(res.status).toBe(403)
  })

  it('parallel signers can sign in any order; last one completes', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
    ], { extraFields: false })
    await send(dana, envelope.id)
    const ben = await signAs(await tokenFor(t, 'ben@example.com'))
    expect(ben.envelopeStatus).toBe('sent')
    const ana = await signAs(await tokenFor(t, 'ana@example.com'))
    expect(ana.envelopeStatus).toBe('completed')
  })

  it('decline ends the envelope and notifies the sender and other invited signers', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
    ])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    expect((await signer(t, token, '/decline', { json: { reason: '' } })).status).toBe(422)
    const view = await json<SignerView>(await signer(t, token, '/decline', { json: { reason: 'Terms changed' } }), 200)
    expect(view.state).toBe('envelope_declined')
    expect(view.documents).toEqual([])
    const env = await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)
    expect(env.status).toBe('declined')
    expect(env.recipients.find((r) => r.email === 'ana@example.com')).toMatchObject({ status: 'declined', declineReason: 'Terms changed' })
    const mails = await t.outbox({ kind: 'declined' })
    expect(mails.map((m) => m.to).sort()).toEqual(['ben@example.com', 'dana@example.com'])
    expect(mails.find((m) => m.to === 'dana@example.com')!.meta.links.envelope).toBe(`http://localhost:5173/envelopes/${envelope.id}`)
    // Ben can no longer act.
    const benToken = await tokenFor(t, 'ben@example.com')
    expect((await json<SignerView>(await signer(t, benToken), 200)).state).toBe('envelope_declined')
    expect((await consent(benToken)).status).toBe(410)
  })

  it('access code: wrong codes count down and lock at 5; the right code opens a signer session', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1, accessCode: 'tulip-42' }])
    await send(dana, envelope.id)
    const mail = (await t.outbox({ kind: 'sign_request', to: 'ana@example.com' }))[0]!
    expect(mail.text).toContain('access code')
    expect(mail.text).not.toContain('tulip-42')
    const token = await tokenFor(t, 'ana@example.com')

    const locked = await json<SignerView>(await signer(t, token), 200)
    expect(locked).toMatchObject({ state: 'access_code_required', documents: [], fields: [], accessCodeAttemptsLeft: 5 })
    expect(locked.recipient.status).toBe('sent') // not "viewed" until the code is passed
    expect((await consent(token)).status).toBe(403)

    const wrong = await json<ApiError>(await signer(t, token, '/access-code', { json: { code: 'nope' } }), 403)
    expect(wrong.error).toMatchObject({ code: 'access_code_required', details: { attemptsLeft: 4 } })
    const ok = await signer(t, token, '/access-code', { json: { code: 'tulip-42' } })
    const cookie = ok.headers.getSetCookie().find((c) => c.startsWith('qs_signer='))!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Path=\/api\/sign/)
    const unlocked = await json<SignerView>(ok, 200)
    expect(unlocked.state).toBe('consent_required')
    const session = cookie.split(';')[0]!
    expect((await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }, cookie: session })).status).toBe(200)
    // Without the cookie the same link stays locked.
    expect((await json<SignerView>(await signer(t, token), 200)).state).toBe('access_code_required')

    // A pass resets the counter: lockout needs 5 consecutive failures; then even the right code is refused.
    for (let i = 0; i < 4; i++) expect((await signer(t, token, '/access-code', { json: { code: `bad-${i}` } })).status).toBe(403)
    expect((await signer(t, token, '/access-code', { json: { code: 'bad-4' } })).status).toBe(423)
    expect((await signer(t, token, '/access-code', { json: { code: 'tulip-42' } })).status).toBe(423)
    const env = await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)
    expect(env.recipients[0]!.accessCodeLocked).toBe(true)
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    expect(trail.events.filter((e) => e.type === 'recipient.access_code_failed')).toHaveLength(6)
    expect(trail.events.filter((e) => e.type === 'recipient.access_code_passed')).toHaveLength(1)
  })

  it('expires lazily on read and by the sweep; the sender is told once', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { expiryDays: 1 } }), 200)
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    t.clock.advance(25 * 60 * 60 * 1000)
    const view = await json<SignerView>(await signer(t, token), 200)
    expect(view.state).toBe('envelope_expired')
    expect((await consent(token)).status).toBe(410)
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)).status).toBe('expired')
    expect((await t.outbox({ kind: 'expired' })).map((m) => m.to)).toEqual(['dana@example.com'])
  })

  it('the completion retry job finishes envelopes whose in-process completion did not run', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }], { extraFields: false })
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    // Simulate a crash between "last signer signed" and completion: mark signed directly.
    const { recipients } = await import('../envelopes/schema')
    await t.deps.db.update(recipients).set({ status: 'signed', signedAt: t.clock() })
    expect(await retryPendingCompletions(t.deps)).toBe(1)
    expect((await json<SignerView>(await signer(t, token), 200)).state).toBe('envelope_completed')
    expect(await retryPendingCompletions(t.deps)).toBe(0)
  })
})
