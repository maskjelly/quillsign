import type { AuditTrail } from '@quillsign/core'
import { readFixture } from '@quillsign/core/fonts-node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { createDraft, json, readyDraft, send, uploadFixture } from './test-support'

// GET /api/envelopes/:id/documents/:docId/preview (task #106): the on-screen read of an original is not
// audited, while GET .../file (the download) still records document.downloaded once the envelope is sent.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

async function sentEnvelope() {
  const { envelope, doc } = await readyDraft(t, dana, [{ name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
  await send(dana, envelope.id)
  return { envelopeId: envelope.id, docId: doc.id }
}

async function downloadEvents(envelopeId: string) {
  const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelopeId}/audit`), 200)
  expect(trail.chain.valid).toBe(true)
  return trail.events.filter((e) => e.type === 'document.downloaded')
}

describe('document preview', () => {
  it('serves the original inline without writing an audit event', async () => {
    const { envelopeId, docId } = await sentEnvelope()
    const before = (await json<AuditTrail>(await dana.request(`/api/envelopes/${envelopeId}/audit`), 200)).events.length

    for (let i = 0; i < 3; i++) {
      const res = await dana.request(`/api/envelopes/${envelopeId}/documents/${docId}/preview`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/pdf')
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(res.headers.get('content-disposition')).toMatch(/^inline; filename="simple\.pdf"/)
      expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(await readFixture('simple')))).toBe(true)
    }

    const after = await json<AuditTrail>(await dana.request(`/api/envelopes/${envelopeId}/audit`), 200)
    expect(after.events).toHaveLength(before)
    expect(after.chain.valid).toBe(true)
    expect(await downloadEvents(envelopeId)).toEqual([])
  })

  it('works for drafts too', async () => {
    const env = await createDraft(dana)
    const doc = await uploadFixture(t, dana, env.id)
    const res = await dana.request(`/api/envelopes/${env.id}/documents/${doc.id}/preview`)
    expect(res.status).toBe(200)
    expect((await res.arrayBuffer()).byteLength).toBe(doc.sizeBytes)
  })

  it('keeps the explicit download audited', async () => {
    const { envelopeId, docId } = await sentEnvelope()
    const res = await dana.request(`/api/envelopes/${envelopeId}/documents/${docId}/file`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/)
    await res.arrayBuffer()

    const events = await downloadEvents(envelopeId)
    expect(events).toHaveLength(1)
    expect(events[0]!.data).toMatchObject({ file: 'original', documentId: docId })
  })

  it('is 404 from another workspace, for unknown documents and 401 signed out', async () => {
    const { envelopeId, docId } = await sentEnvelope()
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    expect(eve.workspaceId).not.toBe(dana.workspaceId)
    expect((await eve.request(`/api/envelopes/${envelopeId}/documents/${docId}/preview`)).status).toBe(404)

    const other = await createDraft(dana, 'Other')
    expect((await dana.request(`/api/envelopes/${other.id}/documents/${docId}/preview`)).status).toBe(404)
    expect((await dana.request(`/api/envelopes/${envelopeId}/documents/doc_missing/preview`)).status).toBe(404)
    expect((await t.request(`/api/envelopes/${envelopeId}/documents/${docId}/preview`)).status).toBe(401)
    expect(await downloadEvents(envelopeId)).toEqual([])
  })
})
