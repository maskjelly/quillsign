import { expect, test } from '@playwright/test'
import type { DocumentInfo, Envelope, SignerView } from '@quillsign/core'
import {
  draft, expectError, expectJson, fixture, http, Jar, outbox, pdfBytes, sendEnv, sign, signFully, signToken, signup,
  uniq, upload, waitMail, waitStatus,
} from './lib'

test.describe('uploads', () => {
  test('non-PDF 415, garbage PDF 422 pdf_invalid, encrypted 422 pdf_encrypted, filename sanitised in download', async () => {
    const u = await signup('Uma Upload')
    const env = await expectJson<Envelope>(await u.req('/api/envelopes', { json: { title: 'uploads' } }), 201)
    const form = (bytes: Uint8Array, name: string, type: string) => {
      const f = new FormData()
      f.set('file', new File([new Uint8Array(bytes)], name, { type }))
      return f
    }
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
    expect((await u.req(`/api/envelopes/${env.id}/documents`, { method: 'POST', body: form(png, 'x.png', 'image/png') })).status).toBe(415)
    await expectError(await upload(u, env.id, new TextEncoder().encode('%PDF-1.7\nthis is not a pdf'), 'bad.pdf'), 422, 'pdf_invalid')
    await expectError(await upload(u, env.id, await fixture('encrypted'), 'enc.pdf'), 422, 'pdf_encrypted')

    const doc = await expectJson<DocumentInfo>(await upload(u, env.id, await fixture('multi-page'), '../../etc/pass"wd\r\n.pdf'), 201)
    expect(doc.filename).not.toContain('/')
    expect(doc.filename).not.toMatch(/[\r\n"]/)
    expect(doc.pageCount).toBeGreaterThan(1)
    const res = await u.req(`/api/envelopes/${env.id}/documents/${doc.id}/file`)
    await pdfBytes(res.clone())
    const cd = res.headers.get('content-disposition') ?? ''
    expect(cd).toMatch(/^attachment;/)
    expect(cd).not.toMatch(/[\r\n]/)
    expect(res.headers.get('cache-control') ?? '').toContain('no-store')
  })
})

test.describe('field validation', () => {
  test('out-of-bounds field, field for a cc, bad page are 422', async () => {
    const u = await signup('Fay Fields')
    const d = await draft(u, [
      { name: 'S', email: uniq('fs'), role: 'signer', routingOrder: 1 },
      { name: 'C', email: uniq('fc'), role: 'cc', routingOrder: 1 },
    ])
    const s = d.envelope.recipients.find((r) => r.role === 'signer')!
    const c = d.envelope.recipients.find((r) => r.role === 'cc')!
    const base = { documentId: d.doc.id, kind: 'signature' as const, page: 0, x: 72, y: 60, w: 180, h: 48 }
    const page = d.doc.pages[0]!
    for (const bad of [
      { ...base, recipientId: s.id, x: page.width - 10 },
      { ...base, recipientId: s.id, y: -5 },
      { ...base, recipientId: s.id, page: 99 },
      { ...base, recipientId: c.id },
      { ...base, recipientId: 'rcp_notmine' },
    ]) {
      const res = await u.req(`/api/envelopes/${d.envelope.id}/fields`, { method: 'PUT', json: { fields: [bad] } })
      expect(res.status, JSON.stringify(bad)).toBe(422)
    }
  })
})

test.describe('remind and correct', () => {
  test('remind adds a token (old one still works) and is throttled; correct revokes old tokens and mails the new address', async () => {
    const u = await signup('Rhea Remind')
    const a = uniq('rc-a'), b = uniq('rc-b'), b2 = uniq('rc-b2')
    const d = await draft(u, [
      { name: 'RC A', email: a, role: 'signer', routingOrder: 1 },
      { name: 'RC B', email: b, role: 'signer', routingOrder: 1 },
    ])
    const env = await sendEnv(u, d.envelope.id)
    const ra = env.recipients.find((r) => r.email === a)!
    const rb = env.recipients.find((r) => r.email === b)!
    const ta1 = await signToken(a, env.id)

    const rem = await u.req(`/api/envelopes/${env.id}/recipients/${ra.id}/remind`, { json: {} })
    // Within the first hour after the invite, remind may be throttled (invite counts toward 1/h); accept 200 or 429.
    expect([200, 429], await rem.clone().text()).toContain(rem.status)
    if (rem.status === 200) {
      const ta2 = await signToken(a, env.id, 'reminder')
      expect(ta2).not.toBe(ta1)
      await expectJson(await sign.view(ta1), 200)
      await expectJson(await sign.view(ta2), 200)
      const again = await u.req(`/api/envelopes/${env.id}/recipients/${ra.id}/remind`, { json: {} })
      expect(again.status).toBe(429)
      expect(again.headers.get('retry-after')).toBeTruthy()
    } else {
      expect(rem.headers.get('retry-after')).toBeTruthy()
    }

    const tb1 = await signToken(b, env.id)
    const corrected = await expectJson<Envelope>(await u.req(`/api/envelopes/${env.id}/recipients/${rb.id}`, { method: 'PATCH', json: { email: b2, name: 'RC B Two' } }), 200)
    expect(corrected.recipients.find((r) => r.id === rb.id)!.email).toBe(b2)
    await expectError(await sign.view(tb1), 404, 'token_invalid')
    const mail = (await outbox({ to: b2, envelopeId: env.id })).at(-1)
    expect(mail, 'no mail to corrected address').toBeTruthy()
    const tb2 = mail!.meta.links.sign!.split('/sign/')[1]!
    const v = await expectJson<SignerView>(await sign.view(tb2), 200)
    expect(v.recipient.email).toBe(b2)

    await signFully(ta1)
    await signFully(tb2)
    await waitStatus(u, env.id, 'completed')
    // Correcting a signed recipient is refused.
    await expectError(await u.req(`/api/envelopes/${env.id}/recipients/${ra.id}`, { method: 'PATCH', json: { name: 'late' } }), 409, 'invalid_state')
  })
})

test.describe('access code after completion (security #78/#79)', () => {
  test('completed envelope: code-protected recipient token needs the code before documents or downloads', async () => {
    const u = await signup('Cole Completed')
    const a = uniq('cc-code')
    const d = await draft(u, [{ name: 'Coded', email: a, role: 'signer', routingOrder: 1, accessCode: 'open-sesame' }])
    const env = await sendEnv(u, d.envelope.id)
    const t = await signToken(a, env.id)
    const jar = new Jar()
    await expectJson(await sign.code(t, 'open-sesame', jar), 200)
    await signFully(t, jar)
    await waitStatus(u, env.id, 'completed')

    // A fresh client holding only the link (e.g. a forwarded email) must not see documents, fields or files.
    const v = await expectJson<SignerView>(await sign.view(t), 200)
    expect.soft(v.state, 'state for a locked completed view').toBe('access_code_required')
    expect.soft(v.documents, 'documents listed without code').toHaveLength(0)
    expect.soft(v.fields, 'fields (with signed values) listed without code').toHaveLength(0)
    expect.soft((await http(`/api/sign/${t}/completed`)).status, 'completed PDF without code').toBe(403)
    expect.soft((await http(`/api/sign/${t}/certificate`)).status, 'certificate without code').toBe(403)
    // With the signer session it works.
    await pdfBytes(await http(`/api/sign/${t}/completed`, { jar }))
    // The completion mail to a code-protected recipient carries no PDF attachment.
    const m = await waitMail({ kind: 'completed', to: a, envelopeId: env.id })
    expect.soft(m.attachments.filter((x) => x.contentType === 'application/pdf'), 'PDF attached to completed mail').toHaveLength(0)
  })
})

test.describe('lists', () => {
  test('pagination: limit + cursor walk every envelope exactly once; q filters by recipient email', async () => {
    const u = await signup('Lia Lists')
    const ids: string[] = []
    for (let i = 0; i < 7; i++) ids.push((await expectJson<Envelope>(await u.req('/api/envelopes', { json: { title: `List ${i}` } }), 201)).id)
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: any = await expectJson(await u.req(`/api/envelopes?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), 200)
      expect(page.items.length).toBeLessThanOrEqual(3)
      seen.push(...page.items.map((x: any) => x.id))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen.sort()).toEqual([...ids].sort())
    await expectError(await u.req('/api/envelopes?limit=500'), 422, 'validation_failed')
    const email = uniq('needle')
    const d = await draft(u, [{ name: 'Needle', email, role: 'signer', routingOrder: 1 }], { title: 'Haystack' })
    const q = await expectJson<any>(await u.req(`/api/envelopes?q=${encodeURIComponent(email.toUpperCase())}`), 200)
    expect(q.items.map((x: any) => x.id)).toEqual([d.envelope.id])
  })
})

