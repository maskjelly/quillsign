import type { AuditTrail, SignerView, SubmitSigningResponse, VerifyResult } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { createDraft, json, readyDraft, send, signer, TINY_PNG, tokenFor, uploadFixture } from '../envelopes/test-support'
import { auditEvents } from './schema'

// POST /api/verify evidence summary (task #167): counts and timestamps only, never names, emails or IPs.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const verify = async (sha256: string) =>
  json<VerifyResult>(await t.request('/api/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sha256 }) }), 200)

async function signAs(token: string): Promise<SubmitSigningResponse> {
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
  const view = await json<SignerView>(await signer(t, token), 200)
  const values = view.fields
    .filter((f) => f.mine && (f.kind === 'text' || f.kind === 'checkbox' || f.kind === 'name'))
    .map((f) => ({ fieldId: f.id, value: f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? '') : 'Agreed' }))
  return json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: { values, signature: { method: 'draw', imagePng: TINY_PNG }, timeZone: 'UTC' } }), 200)
}

async function trailOf(envelopeId: string): Promise<AuditTrail> {
  return json<AuditTrail>(await dana.request(`/api/envelopes/${envelopeId}/audit`), 200)
}

describe('verify evidence summary', () => {
  it('summarises a matched envelope with counts only, tracking signing progress', async () => {
    const { envelope, doc } = await readyDraft(t, dana, [
      { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 2 },
      { name: 'Cy Watts', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
    ])
    await send(dana, envelope.id)

    const sent = await verify(doc.sha256)
    expect(sent).toMatchObject({ match: 'original', envelopeId: envelope.id, status: 'sent' })
    expect(sent.match !== 'none' && sent.summary).toEqual({
      sentAt: '2026-12-24T10:00:00.000Z',
      signers: { total: 2, signed: 0 }, // the cc recipient is not a signer
      auditEvents: (await trailOf(envelope.id)).events.length,
      chainValid: true,
    })

    // Downloading the original records an audit event, but the public count ignores downloads (task #171).
    const sentCount = sent.match !== 'none' ? sent.summary!.auditEvents : -1
    expect((await dana.request(`/api/envelopes/${envelope.id}/documents/${doc.id}/file`)).status).toBe(200)
    expect((await trailOf(envelope.id)).events.length).toBe(sentCount + 1)
    const afterDownload = await verify(doc.sha256)
    expect(afterDownload.match !== 'none' && afterDownload.summary!.auditEvents).toBe(sentCount)

    t.clock.advance(60_000)
    await signAs(await tokenFor(t, 'ana@example.com'))
    const partly = await verify(doc.sha256)
    expect(partly.match !== 'none' && partly.summary?.signers).toEqual({ total: 2, signed: 1 })

    await signAs(await tokenFor(t, 'ben@example.com'))
    const trail = await trailOf(envelope.id)
    const completedSha256 = trail.events.find((e) => e.type === 'envelope.completed')!.data.completedSha256 as string
    const done = await verify(completedSha256)
    expect(done).toMatchObject({ match: 'completed', status: 'completed', completedAt: '2026-12-24T10:01:00.000Z' })
    expect(done.match !== 'none' && done.summary).toMatchObject({
      sentAt: '2026-12-24T10:00:00.000Z',
      signers: { total: 2, signed: 2 },
      chainValid: true,
    })
    // Events up to and including envelope.completed, without the earlier download.
    const completedSeq = trail.events.find((e) => e.type === 'envelope.completed')!.seq
    const atCompletion = trail.events.filter((e) => e.seq <= completedSeq && e.type !== 'document.downloaded').length
    expect(atCompletion).toBe(trail.events.slice(0, completedSeq).length - 1)
    expect(done.match !== 'none' && done.summary!.auditEvents).toBe(atCompletion)

    // Later downloads of the signed PDF and the certificate grow the trail but not the public count.
    for (const file of ['completed', 'certificate']) expect((await dana.request(`/api/envelopes/${envelope.id}/${file}`)).status).toBe(200)
    expect((await trailOf(envelope.id)).events.length).toBeGreaterThan(trail.events.length)
    const later = await verify(completedSha256)
    expect(later.match !== 'none' && later.summary!.auditEvents).toBe(atCompletion)

    // Public endpoint: nothing identifying about the sender or the recipients.
    const body = JSON.stringify(done)
    for (const pii of ['@', 'Ana', 'Ben', 'Cy Watts', 'Dana', 'TestAgent']) expect(body).not.toContain(pii)
  })

  it('reports a broken audit chain without exposing the events', async () => {
    const { envelope, doc } = await readyDraft(t, dana, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    await t.deps.db.update(auditEvents).set({ data: { tampered: true } }).where(and(eq(auditEvents.envelopeId, envelope.id), eq(auditEvents.seq, 1)))
    const res = await verify(doc.sha256)
    expect(res.match !== 'none' && res.summary).toMatchObject({ chainValid: false, signers: { total: 1, signed: 0 } })
    expect(JSON.stringify(res)).not.toContain('tampered')
  })

  it('leaves no-match responses unchanged, and drafts never match', async () => {
    expect(await verify('0'.repeat(64))).toEqual({ match: 'none' })
    const draft = await createDraft(dana)
    const doc = await uploadFixture(t, dana, draft.id)
    expect(await verify(doc.sha256)).toEqual({ match: 'none' })
  })
})
