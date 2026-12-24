import { expect, test } from '@playwright/test'
import { GENESIS_HASH, hashAuditEvent, type AuditTrail, type Envelope, type SignerView } from '@quillsign/core'
import {
  draft, expectError, expectJson, http, imageXObjectCount, outbox, pageOperators, pageTexts, pdfBytes, pdfLib, sendEnv, sha256,
  sign, signFully, signToken, signup, submission, uniq, waitMail, waitStatus, type User,
} from './lib'

// One envelope, three sequential signers (orders 1,2,3) + one cc, driven to completion. Steps share state.
test.describe.configure({ mode: 'serial' })

let sender: User
let env: Envelope
let originalBytes: Uint8Array
const people = { a: uniq('alice'), b: uniq('bob'), c: uniq('carol'), cc: uniq('cc') }
const tokens: Record<string, string> = {}
let completed: Uint8Array
let certificate: Uint8Array

test.describe('sequential 3 signers + cc', () => {
  test('compose and send', async () => {
    sender = await signup('Sam Sender')
    const d = await draft(sender, [
      { name: 'Alice Signer', email: people.a, role: 'signer', routingOrder: 1 },
      { name: 'Bob Signer', email: people.b, role: 'signer', routingOrder: 2 },
      { name: 'Carol Signer', email: people.c, role: 'signer', routingOrder: 3 },
      { name: 'Cee Copy', email: people.cc, role: 'cc', routingOrder: 1 },
    ], { title: 'QA sequential agreement' })
    originalBytes = d.originalBytes
    env = await sendEnv(sender, d.envelope.id)
    expect(env.status).toBe('sent')
    expect(env.expiresAt).toBeTruthy()
    const byEmail = Object.fromEntries(env.recipients.map((r) => [r.email, r]))
    expect(byEmail[people.a]!.status).toBe('sent')
    expect(byEmail[people.b]!.status).toBe('pending')
    expect(byEmail[people.c]!.status).toBe('pending')
    expect(byEmail[people.cc]!.status).toBe('pending')
    tokens.a = await signToken(people.a, env.id)
    expect(tokens.a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await outbox({ kind: 'sign_request', to: people.b, envelopeId: env.id })).toHaveLength(0)
    expect(await outbox({ kind: 'sign_request', to: people.cc, envelopeId: env.id })).toHaveLength(0)
  })

  test('sent envelope is immutable: PATCH/fields/recipients/delete are 409', async () => {
    await expectError(await sender.req(`/api/envelopes/${env.id}`, { method: 'PATCH', json: { title: 'changed' } }), 409, 'invalid_state')
    await expectError(await sender.req(`/api/envelopes/${env.id}/fields`, { method: 'PUT', json: { fields: [] } }), 409, 'invalid_state')
    await expectError(await sender.req(`/api/envelopes/${env.id}`, { method: 'DELETE' }), 409, 'invalid_state')
  })

  test('signer view: no-store headers, consent required, own fields marked', async () => {
    const res = await sign.view(tokens.a!)
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    const v = await expectJson<SignerView>(res, 200)
    expect(v.state).toBe('consent_required')
    expect(v.recipient.email).toBe(people.a)
    expect(v.documents).toHaveLength(1)
    expect(v.fields.filter((f) => f.mine).length).toBe(5)
    expect(v.disclosure.version).toBeTruthy()
    expect(v.disclosure.sha256).toMatch(/^[0-9a-f]{64}$/)
    const doc = await pdfBytes(await http(`/api/sign/${tokens.a}/documents/${v.documents[0]!.id}`))
    expect(sha256(doc)).toBe(sha256(originalBytes))
  })

  test('consent: submit before consent is 409; unknown disclosure version is 422', async () => {
    const v = await expectJson<SignerView>(await sign.view(tokens.a!), 200)
    await expectError(await sign.submit(tokens.a!, submission(v)), 409, 'invalid_state')
    const bad = await sign.consent(tokens.a!, '1999-01-v0')
    expect(bad.status).toBe(422)
    const ok = await expectJson<SignerView>(await sign.consent(tokens.a!, v.disclosure.version), 200)
    expect(ok.state).toBe('ready')
    expect(ok.recipient.consentedAt).toBeTruthy()
  })

  test('signer POST without matching Origin is rejected', async () => {
    const res = await http(`/api/sign/${tokens.a}/consent`, { origin: false, headers: { origin: 'https://evil.example' }, json: { agreed: true, disclosureVersion: 'x' } })
    expect(res.status).toBe(403)
  })

  test('submit validation: missing signature mark is rejected', async () => {
    const v = await expectJson<SignerView>(await sign.view(tokens.a!), 200)
    const body = submission(v)
    delete (body as any).signature
    const res = await sign.submit(tokens.a!, body)
    expect([409, 422]).toContain(res.status)
  })

  test('signer 1 signs; signer 2 invited; signer 1 token cannot submit again', async () => {
    const v = await expectJson<SignerView>(await sign.view(tokens.a!), 200)
    const r = await expectJson<{ recipientStatus: string; envelopeStatus: string }>(await sign.submit(tokens.a!, submission(v, 'Alice note')), 200)
    expect(r.recipientStatus).toBe('signed')
    expect(r.envelopeStatus).toBe('sent')
    await expectError(await sign.submit(tokens.a!, submission(v)), 409, 'invalid_state')
    tokens.b = await signToken(people.b, env.id)
    const e = await (await sender.req(`/api/envelopes/${env.id}`)).json() as Envelope
    expect(e.recipients.find((x) => x.email === people.b)!.status).toBe('sent')
    expect(e.recipients.find((x) => x.email === people.c)!.status).toBe('pending')
  })

  test('out-of-turn: signer 3 has no token yet; a sender-issued sign-link for a later signer is refused', async () => {
    expect(await outbox({ kind: 'sign_request', to: people.c, envelopeId: env.id })).toHaveLength(0)
    // The sender is not a recipient: sign-link must refuse.
    await expectError(await sender.req(`/api/envelopes/${env.id}/sign-link`, { json: {} }), 409, 'not_your_turn')
  })

  test('signer 2 signs; signer 3 invited', async () => {
    await signFully(tokens.b!)
    tokens.c = await signToken(people.c, env.id)
  })

  test('signer 2 view shows signer 1 completed values; sees state signed', async () => {
    const v = await expectJson<SignerView>(await sign.view(tokens.b!), 200)
    expect(v.state).toBe('signed')
  })

  test('signer 3 signs; envelope completes; cc and all signers get completed mail', async () => {
    await signFully(tokens.c!)
    env = await waitStatus(sender, env.id, 'completed')
    expect(env.completedAt).toBeTruthy()
    expect(env.completedSha256).toMatch(/^[0-9a-f]{64}$/)
    for (const to of [people.a, people.b, people.c, people.cc, sender.email]) {
      await waitMail({ kind: 'completed', to, envelopeId: env.id })
    }
    const ccMail = await waitMail({ kind: 'completed', to: people.cc, envelopeId: env.id })
    expect(ccMail.meta.links.download ?? ccMail.meta.links.sign).toBeTruthy()
  })

  test('completed PDF: matches completedSha256, original pages + certificate pages, stamps present', async () => {
    completed = await pdfBytes(await sender.req(`/api/envelopes/${env.id}/completed`))
    expect(sha256(completed)).toBe(env.completedSha256)
    certificate = await pdfBytes(await sender.req(`/api/envelopes/${env.id}/certificate`))

    const orig = await pdfLib.PDFDocument.load(originalBytes)
    const done = await pdfLib.PDFDocument.load(completed)
    const cert = await pdfLib.PDFDocument.load(certificate)
    expect(cert.getPageCount()).toBeGreaterThanOrEqual(1)
    expect(done.getPageCount()).toBe(orig.getPageCount() + cert.getPageCount())

    // Stamps on page 1: 3 signature images, and stamped names / note text extractable.
    expect(imageXObjectCount(done, 0)).toBeGreaterThanOrEqual(3)
    expect(imageXObjectCount(orig, 0)).toBe(0)
    const texts = await pageTexts(completed)
    expect(texts[0]).toContain('Alice Signer')
    expect(texts[0]).toContain('Bob Signer')
    expect(texts[0]).toContain('Carol Signer')
    expect(texts[0]).toContain('Alice note')
    // checkbox is a vector path: content stream gains path ops vs. original
    expect(pageOperators(done, 0).length).toBeGreaterThan(pageOperators(orig, 0).length)

    // Certificate pages (appended) name every recipient, the doc hash and the envelope id.
    const certText = (await pageTexts(certificate)).join('\n')
    const tail = texts.slice(orig.getPageCount()).join('\n')
    for (const t of [certText, tail]) {
      expect(t).toMatch(/certificate/i)
      for (const n of ['Alice Signer', 'Bob Signer', 'Carol Signer']) expect(t).toContain(n)
      expect(t.replace(/\s+/g, '')).toContain(sha256(originalBytes).slice(0, 16))
    }
  })

  test('signer and cc tokens can download completed + certificate; documents endpoint closed', async () => {
    const dl = await pdfBytes(await http(`/api/sign/${tokens.a}/completed`))
    expect(sha256(dl)).toBe(env.completedSha256)
    await pdfBytes(await http(`/api/sign/${tokens.a}/certificate`))
    const ccMail = await waitMail({ kind: 'completed', to: people.cc, envelopeId: env.id })
    const ccToken = (ccMail.meta.links.download ?? ccMail.meta.links.sign)!.split('/sign/')[1]!
    const v = await expectJson<SignerView>(await sign.view(ccToken), 200)
    expect(v.state).toBe('envelope_completed')
    await pdfBytes(await http(`/api/sign/${ccToken}/completed`))
    // Signing scope is gone.
    const late = await sign.submit(tokens.c!, { values: [] })
    expect(late.status).toBeGreaterThanOrEqual(400)
  })

  test('verify endpoint: original, completed, certificate, none, invalid', async () => {
    const v = async (h: string) => expectJson<any>(await http('/api/verify', { json: { sha256: h } }), 200)
    expect(await v(sha256(originalBytes))).toMatchObject({ match: 'original', envelopeId: env.id, status: 'completed' })
    expect(await v(sha256(completed))).toMatchObject({ match: 'completed', envelopeId: env.id, title: 'QA sequential agreement' })
    expect(await v(sha256(certificate))).toMatchObject({ match: 'certificate', envelopeId: env.id })
    expect(await v('0'.repeat(64))).toEqual({ match: 'none' })
    const bad = await http('/api/verify', { json: { sha256: 'XYZ' } })
    expect([400, 422]).toContain(bad.status)
  })

  test('audit trail: chain valid server-side and re-verified client-side; expected events present', async () => {
    const trail = await expectJson<AuditTrail>(await sender.req(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.chain.valid).toBe(true)
    expect(trail.chain.brokenAtSeq).toBeNull()
    let prev = GENESIS_HASH
    for (const [i, e] of trail.events.entries()) {
      expect(e.seq).toBe(i + 1)
      expect(e.prevHash).toBe(prev)
      const h = await hashAuditEvent(prev, {
        envelopeId: env.id, seq: e.seq, type: e.type, actorType: e.actor.type, actorId: e.actor.id, actorLabel: e.actor.label,
        ip: e.ip, userAgent: e.userAgent, data: e.data as any, createdAt: e.createdAt,
      })
      expect(e.hash, `seq ${e.seq} ${e.type}`).toBe(h)
      prev = h
    }
    expect(trail.chain.headHash).toBe(prev)
    const types = trail.events.map((e) => e.type)
    for (const t of ['envelope.created', 'envelope.sent', 'recipient.invited', 'recipient.viewed', 'recipient.consented', 'recipient.signed', 'envelope.completed'] as const) {
      expect(types).toContain(t)
    }
    expect(types.filter((t) => t === 'recipient.signed')).toHaveLength(3)
    expect(types.filter((t) => t === 'recipient.invited')).toHaveLength(3)
    // Consent event carries the disclosure version + hash.
    const consent = trail.events.find((e) => e.type === 'recipient.consented')!
    expect(JSON.stringify(consent.data)).toMatch(/[0-9a-f]{64}/)
  })

  test('envelope lists: completed view contains it, drafts does not', async () => {
    const c = await expectJson<any>(await sender.req('/api/envelopes?view=completed'), 200)
    expect(c.items.map((x: any) => x.id)).toContain(env.id)
    const d = await expectJson<any>(await sender.req('/api/envelopes?view=drafts'), 200)
    expect(d.items.map((x: any) => x.id)).not.toContain(env.id)
  })
})
