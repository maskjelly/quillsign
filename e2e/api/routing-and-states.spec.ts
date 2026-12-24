import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { AuditTrail, Envelope, SignerView } from '@quillsign/core'
import {
  DATA_DIR, draft, expectError, expectJson, getEnv, http, Jar, outbox, pdfBytes, sendEnv, sign, signFully, signToken, signup,
  submission, uniq, waitMail, waitStatus,
} from './lib'

test.describe('parallel routing', () => {
  test('all order-1 signers invited at once; completes only after both sign', async () => {
    const s = await signup('Pat Parallel')
    const a = uniq('par-a'), b = uniq('par-b')
    const d = await draft(s, [
      { name: 'Par A', email: a, role: 'signer', routingOrder: 1 },
      { name: 'Par B', email: b, role: 'signer', routingOrder: 1 },
    ])
    const env = await sendEnv(s, d.envelope.id)
    expect(env.recipients.every((r) => r.status === 'sent')).toBe(true)
    const ta = await signToken(a, env.id)
    const tb = await signToken(b, env.id)
    // B may sign first (no ordering between parallel signers).
    const r1 = await signFully(tb)
    expect(r1.envelopeStatus).toBe('sent')
    expect((await getEnv(s, env.id)).status).toBe('sent')
    await signFully(ta)
    await waitStatus(s, env.id, 'completed')
  })
})

test.describe('out-of-turn', () => {
  test('sender who is signer #2 cannot get a sign link until signer #1 signs', async () => {
    const s = await signup('Owen Order')
    const first = uniq('first')
    const d = await draft(s, [
      { name: 'First Signer', email: first, role: 'signer', routingOrder: 1 },
      { name: 'Owen Order', email: s.email, role: 'signer', routingOrder: 2 },
    ])
    const env = await sendEnv(s, d.envelope.id)
    await expectError(await s.req(`/api/envelopes/${env.id}/sign-link`, { json: {} }), 409, 'not_your_turn')
    const list = await expectJson<any>(await s.req('/api/envelopes?view=action_required'), 200)
    expect(list.items.map((x: any) => x.id)).not.toContain(env.id)

    await signFully(await signToken(first, env.id))
    const { url } = await expectJson<{ url: string }>(await s.req(`/api/envelopes/${env.id}/sign-link`, { json: {} }), 200)
    const list2 = await expectJson<any>(await s.req('/api/envelopes?view=action_required'), 200)
    expect(list2.items.map((x: any) => x.id)).toContain(env.id)
    await signFully(url.split('/sign/')[1]!)
    await waitStatus(s, env.id, 'completed')
  })

  test('step-2 signer reached through a remind on a pending recipient is refused', async () => {
    const s = await signup('Rex Remind')
    const a = uniq('rem-a'), b = uniq('rem-b')
    const d = await draft(s, [
      { name: 'Rem A', email: a, role: 'signer', routingOrder: 1 },
      { name: 'Rem B', email: b, role: 'signer', routingOrder: 2 },
    ])
    const env = await sendEnv(s, d.envelope.id)
    const rb = env.recipients.find((r) => r.email === b)!
    const res = await s.req(`/api/envelopes/${env.id}/recipients/${rb.id}/remind`, { json: {} })
    expect(res.status, await res.text()).toBe(409)
    expect(await outbox({ to: b, envelopeId: env.id })).toHaveLength(0)
  })

  test('correcting a not-yet-invited step-2 signer does not mail them a signing link early', async () => {
    const s = await signup('Cory Correct')
    const a = uniq('cor-a'), b = uniq('cor-b'), b2 = uniq('cor-b2')
    const d = await draft(s, [
      { name: 'Cor A', email: a, role: 'signer', routingOrder: 1 },
      { name: 'Cor B', email: b, role: 'signer', routingOrder: 2 },
    ])
    const env = await sendEnv(s, d.envelope.id)
    const rb = env.recipients.find((r) => r.email === b)!
    await expectJson(await s.req(`/api/envelopes/${env.id}/recipients/${rb.id}`, { method: 'PATCH', json: { email: b2 } }), 200)
    expect((await outbox({ to: b2, envelopeId: env.id })).filter((m) => m.meta.links.sign)).toHaveLength(0)
    await signFully(await signToken(a, env.id))
    await signFully(await signToken(b2, env.id))
    await waitStatus(s, env.id, 'completed')
  })
})

test.describe('access code', () => {
  test('code gates documents and actions; wrong code counts down; right code sets qs_signer; 5 failures lock', async () => {
    const s = await signup('Ada Access')
    const a = uniq('code-a'), b = uniq('code-b')
    const d = await draft(s, [
      { name: 'Code A', email: a, role: 'signer', routingOrder: 1, accessCode: 'sesame-42' },
      { name: 'Code B', email: b, role: 'signer', routingOrder: 1, accessCode: 'other-77' },
    ])
    expect(d.envelope.recipients.every((r) => r.hasAccessCode)).toBe(true)
    expect(JSON.stringify(d.envelope)).not.toContain('sesame-42')
    const env = await sendEnv(s, d.envelope.id)
    const ta = await signToken(a, env.id)
    const mail = await waitMail({ kind: 'sign_request', to: a, envelopeId: env.id })
    expect(JSON.stringify(mail)).not.toContain('sesame-42')

    const locked = await expectJson<SignerView>(await sign.view(ta), 200)
    expect(locked.state).toBe('access_code_required')
    expect(locked.documents).toHaveLength(0)
    expect(locked.fields).toHaveLength(0)
    const docId = d.doc.id
    expect((await http(`/api/sign/${ta}/documents/${docId}`)).status).toBeGreaterThanOrEqual(400)
    expect((await sign.consent(ta, locked.disclosure.version)).status).toBe(403)
    // not viewed yet
    expect((await getEnv(s, env.id)).recipients.find((r) => r.email === a)!.status).toBe('sent')

    const wrong = await expectError(await sign.code(ta, 'nope-nope'), 403, 'access_code_required')
    expect((wrong.details as any)?.attemptsLeft).toBe(4)

    const jar = new Jar()
    const ok = await sign.code(ta, 'sesame-42', jar)
    const sc = ok.headers.getSetCookie().join('\n')
    const v = await expectJson<SignerView>(ok, 200)
    expect(sc).toMatch(/qs_signer=/)
    expect(sc.toLowerCase()).toContain('httponly')
    expect(sc).toMatch(/Path=\/api\/sign/i)
    expect(v.documents).toHaveLength(1)
    // Without the cookie, still gated.
    expect((await expectJson<SignerView>(await sign.view(ta), 200)).state).toBe('access_code_required')
    await pdfBytes(await http(`/api/sign/${ta}/documents/${docId}`, { jar }))
    await signFully(ta, jar)

    // B: lock after 5 failures.
    const tb = await signToken(b, env.id)
    for (let i = 0; i < 4; i++) await expectError(await sign.code(tb, `bad-${i}-x`), 403, 'access_code_required')
    const fifth = await sign.code(tb, 'bad-5-x')
    expect([403, 423]).toContain(fifth.status)
    await expectError(await sign.code(tb, 'other-77'), 423, 'access_code_locked')
    const e = await getEnv(s, env.id)
    expect(e.recipients.find((r) => r.email === b)!.accessCodeLocked).toBe(true)
    const trail = await expectJson<AuditTrail>(await s.req(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.some((x) => x.type === 'recipient.access_code_failed')).toBe(true)
    expect(trail.events.some((x) => x.type === 'recipient.access_code_passed')).toBe(true)
  })
})

test.describe('decline', () => {
  test('decline makes the envelope declined, notifies sender, blocks remaining signers and downloads', async () => {
    const s = await signup('Dee Decline')
    const a = uniq('dec-a'), b = uniq('dec-b'), c = uniq('dec-c')
    const d = await draft(s, [
      { name: 'Dec A', email: a, role: 'signer', routingOrder: 1 },
      { name: 'Dec B', email: b, role: 'signer', routingOrder: 1 },
      { name: 'Dec C', email: c, role: 'signer', routingOrder: 2 },
    ])
    const env = await sendEnv(s, d.envelope.id)
    const ta = await signToken(a, env.id)
    const tb = await signToken(b, env.id)
    const vb = await expectJson<SignerView>(await sign.consent(tb, (await expectJson<SignerView>(await sign.view(tb), 200)).disclosure.version), 200)

    const emptyReason = await sign.decline(ta, '')
    expect(emptyReason.status).toBeGreaterThanOrEqual(400)

    const dv = await expectJson<SignerView>(await sign.decline(ta, 'Terms are wrong'), 200)
    expect(['declined', 'envelope_declined']).toContain(dv.state)
    const e = await getEnv(s, env.id)
    expect(e.status).toBe('declined')
    expect(e.declinedAt).toBeTruthy()
    expect(e.recipients.find((r) => r.email === a)!.declineReason).toBe('Terms are wrong')
    await waitMail({ kind: 'declined', to: s.email, envelopeId: env.id })
    await waitMail({ kind: 'declined', to: b, envelopeId: env.id })

    const after = await sign.submit(tb, submission(vb))
    expect([409, 410]).toContain(after.status)
    const viewB = await expectJson<SignerView>(await sign.view(tb), 200)
    expect(viewB.state).toBe('envelope_declined')
    expect(viewB.documents).toHaveLength(0)
    expect((await http(`/api/sign/${tb}/documents/${d.doc.id}`)).status).toBe(410)
    expect(await outbox({ kind: 'sign_request', to: c, envelopeId: env.id })).toHaveLength(0)
    await expectError(await s.req(`/api/envelopes/${env.id}/void`, { json: { reason: 'too late' } }), 409, 'invalid_state')
    await expectError(await s.req(`/api/envelopes/${env.id}/completed`), 409, 'invalid_state')
  })
})

test.describe('void', () => {
  test('void requires a reason, ends signing, notifies invited recipients', async () => {
    const s = await signup('Val Void')
    const a = uniq('void-a'), b = uniq('void-b')
    const d = await draft(s, [
      { name: 'Void A', email: a, role: 'signer', routingOrder: 1 },
      { name: 'Void B', email: b, role: 'signer', routingOrder: 2 },
    ])
    await expectError(await s.req(`/api/envelopes/${d.envelope.id}/void`, { json: { reason: 'draft' } }), 409, 'invalid_state')
    const env = await sendEnv(s, d.envelope.id)
    const ta = await signToken(a, env.id)
    const v = await expectJson<SignerView>(await sign.view(ta), 200)
    await expectError(await s.req(`/api/envelopes/${env.id}/void`, { json: { reason: '' } }), 422, 'validation_failed')
    const voided = await expectJson<Envelope>(await s.req(`/api/envelopes/${env.id}/void`, { json: { reason: 'Wrong version attached' } }), 200)
    expect(voided.status).toBe('voided')
    expect(voided.voidReason).toBe('Wrong version attached')
    await waitMail({ kind: 'voided', to: a, envelopeId: env.id })
    expect(await outbox({ kind: 'voided', to: b, envelopeId: env.id })).toHaveLength(0)

    const sub = await sign.submit(ta, submission(v))
    expect([409, 410]).toContain(sub.status)
    expect((await sign.consent(ta, v.disclosure.version)).status).toBeGreaterThanOrEqual(400)
    expect((await sign.decline(ta, 'nah')).status).toBeGreaterThanOrEqual(400)
    const tv = await expectJson<SignerView>(await sign.view(ta), 200)
    expect(tv.state).toBe('envelope_voided')
    expect(tv.documents).toHaveLength(0)
    await expectError(await http(`/api/sign/${ta}/documents/${d.doc.id}`), 410, 'envelope_closed')
    await expectError(await s.req(`/api/envelopes/${env.id}/void`, { json: { reason: 'again' } }), 409, 'invalid_state')
    const trail = await expectJson<AuditTrail>(await s.req(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.at(-1)!.type).toBe('envelope.voided')
    expect(trail.chain.valid).toBe(true)
  })
})

test.describe('expiry', () => {
  test('a sent envelope past expires_at is expired on read; signer gets envelope_expired / 410', async () => {
    const s = await signup('Eve Expiry')
    const a = uniq('exp-a')
    const d = await draft(s, [{ name: 'Exp A', email: a, role: 'signer', routingOrder: 1 }], { expiryDays: 1 })
    const env = await sendEnv(s, d.envelope.id)
    expect(new Date(env.expiresAt!).getTime() - new Date(env.sentAt!).getTime()).toBe(86_400_000)
    const ta = await signToken(a, env.id)
    const v = await expectJson<SignerView>(await sign.view(ta), 200)
    await expectJson(await sign.consent(ta, v.disclosure.version), 200)

    // No clock control over HTTP: move expires_at into the past (the only DB write in this suite).
    execFileSync('sqlite3', [path.join(DATA_DIR, 'quillsign.db'), `UPDATE envelopes SET expires_at = ${Date.now() - 60_000} WHERE id = '${env.id}'`])

    const sub = await sign.submit(ta, submission(v))
    expect([409, 410]).toContain(sub.status)
    const tv = await sign.view(ta)
    if (tv.status === 200) expect(((await tv.json()) as SignerView).state).toBe('envelope_expired')
    else expect(tv.status).toBe(410)
    const e = await getEnv(s, env.id)
    expect(e.status).toBe('expired')
    expect(e.expiredAt).toBeTruthy()
    await waitMail({ kind: 'expired', to: s.email, envelopeId: env.id })
    const trail = await expectJson<AuditTrail>(await s.req(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.some((x) => x.type === 'envelope.expired')).toBe(true)
    expect(trail.events.some((x) => x.type === 'recipient.signed')).toBe(false)
    expect(trail.chain.valid).toBe(true)
  })
})
