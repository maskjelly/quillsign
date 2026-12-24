import type { AuditTrail, Envelope, SignerView } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { eq, like, or } from 'drizzle-orm'
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { envelopes } from '../envelopes/schema'
import { createDraft, json, putFields, putRecipients, send, signer, tokenFor, TINY_PNG, upload } from '../envelopes/test-support'
import { files } from '../files/schema'
import { retryPendingCompletions } from './jobs'
import { envelopeCompletions } from './schema'
import { completeEnvelope, MAX_COMPLETION_ATTEMPTS } from './service'

// #117: a document whose form cannot be flattened (PdfFlattenError) is a permanent completion failure: one
// attempt, no retries, an envelope.completion_failed audit event and a completionProblem the sender sees.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

/** A text field holding CJK text (no bundled font covers it) and no appearance stream: it cannot be flattened. */
async function unflattenableForm(): Promise<Uint8Array> {
  const src = await PDFDocument.create()
  const page = src.addPage([612, 792])
  src.getForm().createTextField('notes').addToPage(page, { x: 72, y: 600, width: 300, height: 24 })
  const loaded = await PDFDocument.load(await src.save())
  const field = loaded.getForm().getTextField('notes')
  field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText('契約書の写し'))
  for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of('AP'))
  return loaded.save({ updateFieldAppearances: false })
}

/** Sent and signed by its only signer; in-process completion already ran (and failed). */
async function signedUnrenderableEnvelope() {
  const draft = await createDraft(dana, 'Form with CJK values')
  const doc = await json<{ id: string }>(await upload(t, dana, draft.id, await unflattenableForm(), 'intake-form.pdf'), 201)
  const withRecipients = await putRecipients(dana, draft.id, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
  const recipientId = withRecipients.recipients[0]!.id
  await putFields(dana, draft.id, [{ recipientId, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60, w: 180, h: 48 }])
  await send(dana, draft.id)
  const token = await tokenFor(t, 'ana@example.com')
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
  await json(await signer(t, token, '/submit', { json: { values: [], signature: { method: 'draw', imagePng: TINY_PNG } } }), 200)
  return { id: draft.id, documentId: doc.id }
}

const envelopeRow = async (id: string) => (await t.deps.db.select().from(envelopes).where(eq(envelopes.id, id)))[0]!
const completionRow = async (id: string) => (await t.deps.db.select().from(envelopeCompletions).where(eq(envelopeCompletions.envelopeId, id)))[0]

describe('#117 PdfFlattenError is a permanent completion failure', () => {
  it('stops after one attempt, records it once in the audit trail and shows the sender why', async () => {
    const { id, documentId } = await signedUnrenderableEnvelope()

    expect(await envelopeRow(id)).toMatchObject({ status: 'sent', completionAttempts: 1, completedFileId: null })
    expect(await completionRow(id)).toMatchObject({ failure: 'unrenderable', failedDocumentId: documentId, leaseId: null })
    expect((await completionRow(id))?.lastError).toMatch(/form fields cannot be flattened/)

    // No retries: the job skips it and direct calls refuse without spending attempts.
    expect(await retryPendingCompletions(t.deps)).toBe(0)
    t.clock.advance(60 * 60_000)
    expect(await retryPendingCompletions(t.deps)).toBe(0)
    expect(await completeEnvelope(t.deps, id)).toBe('render_failed')
    expect((await envelopeRow(id)).completionAttempts).toBe(1)

    // Nothing was published or mailed, and no completion blobs were left behind.
    const outputs = await t.deps.db.select().from(files).where(or(like(files.storageKey, `completed/${id}/%`), like(files.storageKey, `certificates/${id}/%`)))
    expect(outputs).toHaveLength(0)
    expect(await t.outbox({ kind: 'completed' })).toHaveLength(0)

    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${id}/audit`), 200)
    expect(trail.chain.valid).toBe(true)
    const failed = trail.events.filter((e) => e.type === 'envelope.completion_failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({
      actor: { type: 'system' },
      data: { reason: 'unrenderable', documentId, documentIndex: 0, filename: 'intake-form.pdf' },
    })

    const env = await json<Envelope>(await dana.request(`/api/envelopes/${id}`), 200)
    expect(env.status).toBe('sent')
    expect(env.completionProblem).toMatchObject({ reason: 'unrenderable', documentId, message: expect.stringMatching(/Void this envelope/) })
  })

  it('voiding clears the problem: the sender can resend a flattened copy', async () => {
    const { id } = await signedUnrenderableEnvelope()
    await json(await dana.request(`/api/envelopes/${id}/void`, { method: 'POST', json: { reason: 'Form cannot be flattened' } }), 200)
    const env = await json<Envelope>(await dana.request(`/api/envelopes/${id}`), 200)
    expect(env.status).toBe('voided')
    expect(env.completionProblem).toBeNull()
  })
})

describe('completionProblem', () => {
  it('is null for a healthy envelope and reports gave_up once every attempt is spent', async () => {
    const draft = await createDraft(dana)
    const doc = await json<{ id: string }>(await upload(t, dana, draft.id, await (await PDFDocument.create().then(async (d) => (d.addPage(), d))).save()), 201)
    const r = await putRecipients(dana, draft.id, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await putFields(dana, draft.id, [{ recipientId: r.recipients[0]!.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60, w: 180, h: 48 }])
    await send(dana, draft.id)
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${draft.id}`), 200)).completionProblem).toBeNull()

    const now = t.clock()
    await t.deps.db.update(envelopes).set({ completionAttempts: MAX_COMPLETION_ATTEMPTS }).where(eq(envelopes.id, draft.id))
    await t.deps.db.insert(envelopeCompletions).values({ envelopeId: draft.id, lastError: 'disk full', createdAt: now, updatedAt: now })
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${draft.id}`), 200)).completionProblem).toMatchObject({ reason: 'gave_up', documentId: null })
  })
})
