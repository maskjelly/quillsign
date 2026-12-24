import type { ApiError, AuditTrail, Envelope, EnvelopeSummary, Paginated, Recipient, SendProblem } from '@quillsign/core'
import { readFixture } from '@quillsign/core/fonts-node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { hashPassword, sha256HexSync } from '../../platform/crypto'
import { createTestApp, type TestApp } from '../../testing/index'
import type { Client, Transaction } from '@libsql/client'
import { inArray } from 'drizzle-orm'
import type { Db } from '../../platform/db'
import { auditEvents } from '../audit/schema'
import { files } from '../files/schema'
import { signingTokens } from '../signing/schema'
import { addMembership } from '../workspaces/service'
import { documents, fields, recipients } from './schema'
import { createDraft, json, putFields, putRecipients, readyDraft, send, signer, tokenFor, upload, uploadFixture, verifyEmail } from './test-support'

// Envelope lifecycle API (ARCHITECTURE §4.1, §10.4): drafts, documents, recipients, fields, send, void,
// remind, correct, list, authz.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

describe('drafts', () => {
  it('creates, reads, updates and deletes a draft with an audit trail', async () => {
    const env = await createDraft(dana)
    expect(env).toMatchObject({ status: 'draft', title: 'Lease agreement', expiryDays: 30, documents: [], recipients: [], fields: [] })
    expect(env.sender.email).toBe('dana@example.com')

    const patched = await json<Envelope>(await dana.request(`/api/envelopes/${env.id}`, { method: 'PATCH', json: { title: 'Lease 2027', expiryDays: 7 } }), 200)
    expect(patched).toMatchObject({ title: 'Lease 2027', expiryDays: 7 })

    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.map((e) => e.type)).toEqual(['envelope.created'])
    expect(trail.chain.valid).toBe(true)
    expect(trail.events[0]!.actor).toMatchObject({ type: 'user', label: 'Dana Okafor <dana@example.com>' })

    expect((await dana.request(`/api/envelopes/${env.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await dana.request(`/api/envelopes/${env.id}`)).status).toBe(404)
  })

  it('deleting drafts removes their documents, recipients, fields and files by ON DELETE CASCADE alone (#193)', async () => {
    // Each delete runs while every connection the pool has opened so far is pinned by an open read transaction,
    // so it lands on a freshly opened connection: cascades must work on whichever connection runs them (#102).
    const drafts = await Promise.all(
      ['NDA', 'Lease', 'Offer'].map((title) =>
        readyDraft(t, dana, [
          { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
          { name: 'Cy Watts', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
        ], { title }),
      ),
    )
    const ids = drafts.map((d) => d.envelope.id)
    const fileIds = (await t.deps.db.select({ id: documents.fileId }).from(documents).where(inArray(documents.envelopeId, ids))).map((r) => r.id)
    const counts = async () => ({
      documents: (await t.deps.db.select({ id: documents.id }).from(documents).where(inArray(documents.envelopeId, ids))).length,
      recipients: (await t.deps.db.select({ id: recipients.id }).from(recipients).where(inArray(recipients.envelopeId, ids))).length,
      fields: (await t.deps.db.select({ id: fields.id }).from(fields).where(inArray(fields.envelopeId, ids))).length,
      files: (await t.deps.db.select({ id: files.id }).from(files).where(inArray(files.id, fileIds))).length,
    })
    expect(await counts()).toEqual({ documents: 3, recipients: 6, fields: 15, files: 3 })

    const client = (t.deps.db as Db & { $client: Client }).$client
    const held: Transaction[] = []
    try {
      for (const id of ids) {
        held.push(...(await Promise.all(Array.from({ length: 4 }, () => client.transaction('read')))))
        expect((await dana.request(`/api/envelopes/${id}`, { method: 'DELETE' })).status).toBe(204)
      }
    } finally {
      for (const tx of held) tx.close()
    }

    expect(await counts()).toEqual({ documents: 0, recipients: 0, fields: 0, files: 0 })
    // The audit trail is append-only and outlives the draft (no FK from audit_events).
    expect((await t.deps.db.select({ id: auditEvents.id }).from(auditEvents).where(inArray(auditEvents.envelopeId, ids))).length).toBeGreaterThan(0)
  })

  it('validates input and requires auth + CSRF', async () => {
    expect((await dana.request('/api/envelopes', { method: 'POST', json: { title: '' } })).status).toBe(422)
    expect((await t.request('/api/envelopes')).status).toBe(401)
    const noCsrf = await t.request('/api/envelopes', {
      method: 'POST',
      headers: { cookie: dana.jar.header(), 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    })
    expect(noCsrf.status).toBe(403)
  })

  it("returns 404 for another user's envelope on every route", async () => {
    const env = await createDraft(dana)
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    for (const [method, path] of [
      ['GET', ''], ['PATCH', ''], ['DELETE', ''], ['PUT', '/recipients'], ['PUT', '/fields'], ['POST', '/send'], ['GET', '/audit'],
    ] as const) {
      const res = await eve.request(`/api/envelopes/${env.id}${path}`, { method, json: method === 'GET' || method === 'DELETE' ? undefined : {} })
      expect(res.status, `${method} ${path}`).toBe(404)
    }
  })
})

describe('documents', () => {
  it('uploads a PDF with hash and page geometry, renames, reorders, downloads and deletes', async () => {
    const env = await createDraft(dana)
    const a = await uploadFixture(t, dana, env.id, 'simple')
    expect(a).toMatchObject({ filename: 'simple.pdf', position: 0, pageCount: 1, pages: [{ width: 612, height: 792, rotation: 0 }] })
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/)
    const b = await uploadFixture(t, dana, env.id, 'rotated-90')
    expect(b.pages[0]).toMatchObject({ width: 792, height: 612, rotation: 90 })

    const moved = await json<Envelope>(await dana.request(`/api/envelopes/${env.id}/documents/${b.id}`, { method: 'PATCH', json: { position: 0, filename: '../../etc/Contract.pdf' } }), 200)
    expect(moved.documents.map((d) => [d.id, d.position])).toEqual([[b.id, 0], [a.id, 1]])
    expect(moved.documents[0]!.filename).toBe('Contract.pdf')

    const file = await dana.request(`/api/envelopes/${env.id}/documents/${a.id}/file`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('application/pdf')
    expect(file.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(await readFixture('simple')))).toBe(true)

    const after = await json<Envelope>(await dana.request(`/api/envelopes/${env.id}/documents/${b.id}`, { method: 'DELETE' }), 200)
    expect(after.documents.map((d) => [d.id, d.position])).toEqual([[a.id, 0]])
  })

  it('rejects non-PDFs (415), encrypted PDFs (422 pdf_encrypted), broken PDFs and oversize files (413)', async () => {
    const env = await createDraft(dana)
    expect((await upload(t, dana, env.id, new TextEncoder().encode('hello'), 'x.pdf')).status).toBe(415)
    const enc = await json<ApiError>(await upload(t, dana, env.id, await readFixture('encrypted')), 422)
    expect(enc.error.code).toBe('pdf_encrypted')
    const broken = await json<ApiError>(await upload(t, dana, env.id, new TextEncoder().encode('%PDF-1.7\n garbage')), 422)
    expect(broken.error.code).toBe('pdf_invalid')

    const small = await createTestApp({ maxUploadBytes: 1000 })
    try {
      const u = await signupAndLogin(small)
      const e = await createDraft(u)
      expect((await upload(small, u, e.id, await readFixture('simple'))).status).toBe(413)
    } finally {
      await small.close()
    }
  })
})

describe('recipients and fields', () => {
  it('full-replaces recipients with stable colour slots and drops fields of removed recipients', async () => {
    const env = await createDraft(dana)
    const doc = await uploadFixture(t, dana, env.id)
    const one = await putRecipients(dana, env.id, [
      { name: 'Ana', email: 'ANA@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 2, accessCode: '2468' },
      { name: 'Cy', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
    ])
    expect(one.recipients.map((r) => [r.email, r.colorIndex, r.hasAccessCode])).toEqual([
      ['ana@example.com', 0, false],
      ['ben@example.com', 1, true],
      ['cy@example.com', 2, false],
    ])
    const [ana, ben, cy] = one.recipients as [Recipient, Recipient, Recipient]
    await putFields(dana, env.id, [{ recipientId: ana.id, documentId: doc.id, kind: 'signature', page: 0, x: 10, y: 10, w: 100, h: 30 }])

    // Remove Ana: her field goes; Ben keeps colour 1; a new recipient takes the free slot 0.
    const two = await putRecipients(dana, env.id, [
      { id: ben.id, name: 'Ben B', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
      { id: cy.id, name: 'Cy', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
      { name: 'Dee', email: 'dee@example.com', role: 'signer', routingOrder: 2 },
    ])
    expect(two.fields).toEqual([])
    expect(two.recipients.find((r) => r.id === ben.id)).toMatchObject({ name: 'Ben B', colorIndex: 1, hasAccessCode: true })
    expect(two.recipients.find((r) => r.email === 'dee@example.com')!.colorIndex).toBe(0)

    const dup = await dana.request(`/api/envelopes/${env.id}/recipients`, {
      method: 'PUT',
      json: { recipients: [{ name: 'A', email: 'a@example.com', role: 'signer', routingOrder: 1 }, { name: 'B', email: 'a@example.com', role: 'cc', routingOrder: 1 }] },
    })
    expect(dup.status).toBe(422)
  })

  it('validates fields: signer only, known document, page range, inside the page', async () => {
    const env = await createDraft(dana)
    const doc = await uploadFixture(t, dana, env.id)
    const e = await putRecipients(dana, env.id, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Cy', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
    ])
    const [ana, cy] = e.recipients as [Recipient, Recipient]
    const bad = await json<ApiError>(
      await dana.request(`/api/envelopes/${env.id}/fields`, {
        method: 'PUT',
        json: {
          fields: [
            { recipientId: cy.id, documentId: doc.id, kind: 'text', page: 0, x: 1, y: 1, w: 10, h: 10 },
            { recipientId: ana.id, documentId: 'doc_nope', kind: 'text', page: 0, x: 1, y: 1, w: 10, h: 10 },
            { recipientId: ana.id, documentId: doc.id, kind: 'text', page: 3, x: 1, y: 1, w: 10, h: 10 },
            { recipientId: ana.id, documentId: doc.id, kind: 'text', page: 0, x: 600, y: 1, w: 50, h: 10 },
          ],
        },
      }),
      422,
    )
    expect((bad.error.details as { path: string }[]).map((d) => d.path)).toEqual(['fields.0.recipientId', 'fields.1.documentId', 'fields.2.page', 'fields.3.x'])

    const ok = await putFields(dana, env.id, [{ recipientId: ana.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 72, w: 150, h: 40 }])
    const fieldId = ok.fields[0]!.id
    const moved = await putFields(dana, env.id, [{ id: fieldId, recipientId: ana.id, documentId: doc.id, kind: 'signature', page: 0, x: 80, y: 90, w: 150, h: 40 }])
    expect(moved.fields).toMatchObject([{ id: fieldId, x: 80, y: 90, required: true }])
  })
})

describe('send', () => {
  it('blocks incomplete drafts with SendProblem details and keeps them editable', async () => {
    const env = await createDraft(dana)
    const res = await json<ApiError>(await dana.request(`/api/envelopes/${env.id}/send`, { method: 'POST', json: {} }), 422)
    expect(res.error.code).toBe('send_blocked')
    expect((res.error.details as SendProblem[]).map((p) => p.code).sort()).toEqual(['no_documents', 'no_signers'])

    await uploadFixture(t, dana, env.id)
    const withSigner = await putRecipients(dana, env.id, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    const res2 = await json<ApiError>(await dana.request(`/api/envelopes/${env.id}/send`, { method: 'POST', json: {} }), 422)
    expect(res2.error.details).toEqual([{ code: 'signer_without_signature_field', recipientId: withSigner.recipients[0]!.id }])
  })

  it('sends: freezes the draft, invites the first routing step with hashed tokens and audits it', async () => {
    const { envelope, doc } = await readyDraft(t, dana, [
      { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 2 },
      { name: 'Cy Watts', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
    ])
    const sent = await send(dana, envelope.id)
    expect(sent.status).toBe('sent')
    expect(sent.sentAt).toBe('2026-12-24T10:00:00.000Z')
    expect(sent.expiresAt).toBe('2027-01-23T10:00:00.000Z')
    expect(Object.fromEntries(sent.recipients.map((r) => [r.email, r.status]))).toEqual({
      'ana@example.com': 'sent',
      'ben@example.com': 'pending',
      'cy@example.com': 'pending',
    })

    const mails = await t.outbox({ kind: 'sign_request' })
    expect(mails.map((m) => m.to)).toEqual(['ana@example.com'])
    expect(mails[0]!.subject).toBe('Dana Okafor sent you "Lease agreement" to sign')
    expect(mails[0]!.text).toContain('Please sign by Friday.')
    const token = await tokenFor(t, 'ana@example.com')
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // Tokens are stored hashed only.
    const stored = await t.deps.db.select({ hash: signingTokens.tokenHash }).from(signingTokens)
    expect(stored.map((r) => r.hash)).toEqual([sha256HexSync(token)])

    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelope.id}/audit`), 200)
    expect(trail.events.map((e) => e.type)).toEqual(['envelope.created', 'envelope.sent', 'recipient.invited'])
    expect(trail.events[1]!.data.documents).toEqual([{ id: doc.id, filename: 'simple.pdf', sha256: doc.sha256, pageCount: 1 }])
    expect(trail.chain.valid).toBe(true)

    // Frozen: no edits, no second send.
    expect((await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { title: 'x' } })).status).toBe(409)
    expect((await dana.request(`/api/envelopes/${envelope.id}`, { method: 'DELETE' })).status).toBe(409)
    expect((await upload(t, dana, envelope.id, await readFixture('simple'))).status).toBe(409)
    expect((await dana.request(`/api/envelopes/${envelope.id}/send`, { method: 'POST', json: {} })).status).toBe(409)
  })

  it('parallel routing invites every signer of order 1 at once', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
    ])
    await send(dana, envelope.id)
    expect((await t.outbox({ kind: 'sign_request' })).map((m) => m.to).sort()).toEqual(['ana@example.com', 'ben@example.com'])
  })
})

describe('void, remind, correct', () => {
  async function sentEnvelope() {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 2 },
    ])
    return send(dana, envelope.id)
  }

  it('voids a sent envelope, mails invited signers and closes their links', async () => {
    const env = await sentEnvelope()
    const token = await tokenFor(t, 'ana@example.com')
    const voided = await json<Envelope>(await dana.request(`/api/envelopes/${env.id}/void`, { method: 'POST', json: { reason: 'Wrong version attached' } }), 200)
    expect(voided).toMatchObject({ status: 'voided', voidReason: 'Wrong version attached' })
    expect((await t.outbox({ kind: 'voided' })).map((m) => m.to)).toEqual(['ana@example.com'])
    const view = await json<{ state: string; documents: unknown[] }>(await signer(t, token), 200)
    expect(view).toMatchObject({ state: 'envelope_voided', documents: [] })
    expect((await signer(t, token, `/documents/${env.documents[0]!.id}`)).status).toBe(410)
    expect((await dana.request(`/api/envelopes/${env.id}/void`, { method: 'POST', json: { reason: 'again' } })).status).toBe(409)
  })

  it('reminds at most once an hour with an extra token; old links keep working', async () => {
    const env = await sentEnvelope()
    const first = await tokenFor(t, 'ana@example.com')
    const ana = env.recipients.find((r) => r.email === 'ana@example.com')!
    await json<Recipient>(await dana.request(`/api/envelopes/${env.id}/recipients/${ana.id}/remind`, { method: 'POST', json: {} }), 200)
    const second = await tokenFor(t, 'ana@example.com', 'reminder')
    expect(second).not.toBe(first)
    const again = await dana.request(`/api/envelopes/${env.id}/recipients/${ana.id}/remind`, { method: 'POST', json: {} })
    expect(again.status).toBe(429)
    expect(again.headers.get('retry-after')).toBe('3600')
    t.clock.advance(61 * 60 * 1000)
    expect((await dana.request(`/api/envelopes/${env.id}/recipients/${ana.id}/remind`, { method: 'POST', json: {} })).status).toBe(200)
    expect((await signer(t, first)).status).toBe(200)
    expect((await signer(t, second)).status).toBe(200)
    // Ben has not been invited yet: no reminder.
    const ben = env.recipients.find((r) => r.email === 'ben@example.com')!
    expect((await dana.request(`/api/envelopes/${env.id}/recipients/${ben.id}/remind`, { method: 'POST', json: {} })).status).toBe(409)
  })

  it('corrects an invited recipient: old links die, the new address gets a fresh link', async () => {
    const env = await sentEnvelope()
    const old = await tokenFor(t, 'ana@example.com')
    const ana = env.recipients.find((r) => r.email === 'ana@example.com')!
    const fixed = await json<Envelope>(
      await dana.request(`/api/envelopes/${env.id}/recipients/${ana.id}`, { method: 'PATCH', json: { email: 'ana.silva@example.com' } }),
      200,
    )
    expect(fixed.recipients.find((r) => r.id === ana.id)).toMatchObject({ email: 'ana.silva@example.com', status: 'sent' })
    expect((await signer(t, old)).status).toBe(404)
    const fresh = await tokenFor(t, 'ana.silva@example.com', 'corrected')
    expect((await signer(t, fresh)).status).toBe(200)
    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events.find((e) => e.type === 'recipient.corrected')).toMatchObject({ data: { oldEmail: 'ana@example.com', newEmail: 'ana.silva@example.com' } })
  })
})

describe('list', () => {
  it('filters by view and search, paginates with an opaque cursor, flags action required', async () => {
    const drafts = []
    for (let i = 0; i < 3; i++) {
      drafts.push(await createDraft(dana, `Draft ${i}`))
      t.clock.advance(1000)
    }
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Dana Okafor', email: 'dana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Zed Quinn', email: 'zed@example.com', role: 'signer', routingOrder: 1 },
    ], { title: 'Mutual NDA' })
    t.clock.advance(1000)
    await send(dana, envelope.id)

    const all = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?limit=2'), 200)
    expect(all.items.map((e) => e.title)).toEqual(['Mutual NDA', 'Draft 2'])
    expect(all.items[0]!.actionRequired).toBe(true)
    expect(all.nextCursor).toBeTruthy()
    const page2 = await json<Paginated<EnvelopeSummary>>(await dana.request(`/api/envelopes?limit=2&cursor=${all.nextCursor}`), 200)
    expect(page2.items.map((e) => e.title)).toEqual(['Draft 1', 'Draft 0'])
    expect(page2.nextCursor).toBeNull()

    const action = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?view=action_required'), 200)
    expect(action.items.map((e) => e.id)).toEqual([envelope.id])
    const waiting = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?view=waiting'), 200)
    expect(waiting.items).toEqual([])
    const draftsView = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?view=drafts'), 200)
    expect(draftsView.items).toHaveLength(3)
    const search = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?q=ZED'), 200)
    expect(search.items.map((e) => e.title)).toEqual(['Mutual NDA'])
    const percent = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?q=%25'), 200)
    expect(percent.items).toEqual([])

    // "Sign now" for the sender who is also a signer (needs a confirmed account email, security #80).
    await verifyEmail(t, dana.user.id)
    const link = await json<{ url: string }>(await dana.request(`/api/envelopes/${envelope.id}/sign-link`, { method: 'POST', json: {} }), 200)
    expect(link.url).toMatch(/^http:\/\/localhost:5173\/sign\/[A-Za-z0-9_-]{43}$/)
    // Another user's list never shows it.
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect((await json<Paginated<EnvelopeSummary>>(await eve.request('/api/envelopes'), 200)).items).toEqual([])
  })

  it('filters by sentAfter and sender server-side, with view, search and pagination, inside the access rules (#168)', async () => {
    // Max is a member of Dana's workspace.
    const max = await signupAndLogin(t, { email: 'max@example.com', name: 'Max Member' })
    await addMembership(t.deps.db, { workspaceId: dana.workspaceId, userId: max.user.id, role: 'member', now: t.clock() })
    expect((await max.request(`/api/workspaces/${dana.workspaceId}/activate`, { method: 'POST', json: {} })).status).toBe(200)
    const zed = [{ name: 'Zed Quinn', email: 'zed@example.com', role: 'signer' as const, routingOrder: 1 }]

    const old = await readyDraft(t, dana, zed, { title: 'Old lease' })
    await send(dana, old.envelope.id) // sent 2026-12-24T10:00Z
    t.clock.advance(2 * 86_400_000)
    const cutoff = t.clock().toISOString()
    const fresh = await readyDraft(t, dana, zed, { title: 'Fresh lease' })
    await send(dana, fresh.envelope.id)
    t.clock.advance(1000)
    const maxSent = await readyDraft(t, max, zed, { title: 'Max NDA' })
    await send(max, maxSent.envelope.id)
    t.clock.advance(1000)
    await createDraft(max, 'Max draft')
    t.clock.advance(1000)
    await createDraft(dana, 'Dana draft')

    const titles = async (u: SignedInUser, qs: string) =>
      (await json<Paginated<EnvelopeSummary>>(await u.request(`/api/envelopes?${qs}`), 200)).items.map((e) => e.title)

    // sentAfter is inclusive and never matches drafts; a date-only value is midnight UTC.
    expect(await titles(dana, `sentAfter=${encodeURIComponent(cutoff)}`)).toEqual(['Max NDA', 'Fresh lease'])
    expect(await titles(dana, 'sentAfter=2026-12-24')).toEqual(['Max NDA', 'Fresh lease', 'Old lease'])
    expect(await titles(dana, 'sentAfter=2027-01-01')).toEqual([])
    // sender: me / others / a user id; combines with view and q.
    expect(await titles(dana, 'sender=me')).toEqual(['Dana draft', 'Fresh lease', 'Old lease'])
    expect(await titles(dana, 'sender=others')).toEqual(['Max draft', 'Max NDA'])
    expect(await titles(dana, `sender=${max.user.id}&view=drafts`)).toEqual(['Max draft'])
    expect(await titles(max, 'sender=me&q=nda')).toEqual(['Max NDA'])
    expect(await titles(dana, `sender=me&sentAfter=${encodeURIComponent(cutoff)}&view=waiting`)).toEqual(['Fresh lease'])
    // Pages are filled from matching rows only, so counts and nextCursor are exact.
    const p1 = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?sender=me&limit=2'), 200)
    expect(p1.items.map((e) => e.title)).toEqual(['Dana draft', 'Fresh lease'])
    expect(p1.nextCursor).toBeTruthy()
    const p2 = await json<Paginated<EnvelopeSummary>>(await dana.request(`/api/envelopes?sender=me&limit=2&cursor=${p1.nextCursor}`), 200)
    expect(p2.items.map((e) => e.title)).toEqual(['Old lease'])
    expect(p2.nextCursor).toBeNull()
    const exact = await json<Paginated<EnvelopeSummary>>(await dana.request('/api/envelopes?sender=others&limit=2'), 200)
    expect(exact.items).toHaveLength(2)
    expect(exact.nextCursor).toBeNull()

    // A member limited to their own envelopes (ee memberEnvelopeAccess 'own') can't widen it with sender.
    t.deps.hooks.envelopeAccess = async () => ({ seeAll: false, editAll: false })
    expect(await titles(max, '')).toEqual(['Max draft', 'Max NDA'])
    expect(await titles(max, `sender=${dana.user.id}`)).toEqual([])
    expect(await titles(max, 'sender=others')).toEqual([])
    expect(await titles(max, `sender=${max.user.id}&sentAfter=2026-12-24`)).toEqual(['Max NDA'])
    // A stranger's id never reveals anything either.
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect(await titles(eve, `sender=${dana.user.id}`)).toEqual([])

    for (const qs of ['sentAfter=yesterday', 'sentAfter=2026-02-30T00:00:00Z', 'sender=everyone', 'sender=usr_%27%20or%201%3D1']) {
      expect((await dana.request(`/api/envelopes?${qs}`)).status, qs).toBe(422)
    }
  })
})

describe('recipients: access-code verifiers cannot come from a request body (task #231)', () => {
  it('ignores accessCodeHash / accessCodeHashes in a PUT body: only a plaintext accessCode sets a code', async () => {
    const env = await createDraft(dana)
    const forged = await hashPassword('PWNED-1')
    const res = await dana.request(`/api/envelopes/${env.id}/recipients`, {
      method: 'PUT',
      json: {
        accessCodeHashes: [forged],
        recipients: [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1, accessCodeHash: forged, accessCodeHashes: [forged] }],
      },
    })
    const out = await json<Envelope>(res, 200)
    expect(out.recipients[0]!.hasAccessCode).toBe(false)
    const rows = await t.deps.db.select({ hash: recipients.accessCodeHash }).from(recipients).where(inArray(recipients.envelopeId, [env.id]))
    expect(rows).toEqual([{ hash: null }])
  })
})
