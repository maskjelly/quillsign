import type { DocumentInfo, Envelope, FieldInput, RecipientInput } from '@quillsign/core'
import { readFixture, type FixtureName } from '@quillsign/core/fonts-node'
import { expect } from 'vitest'
import type { SignedInUser } from '../../testing/auth'
import type { TestApp } from '../../testing/index'
import { eq } from 'drizzle-orm'
import { users } from '../auth/schema'

// Helpers for envelope / signer integration tests (not a test file itself).

/** A real 1×1 PNG (valid for pdf-lib embedPng), as an AdoptedMark data URL. */
export const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

export async function json<T>(res: Response, status: number): Promise<T> {
  const body = await res.text()
  expect(res.status, body).toBe(status)
  return (body ? JSON.parse(body) : null) as T
}

export async function createDraft(u: SignedInUser, title = 'Lease agreement'): Promise<Envelope> {
  return json<Envelope>(await u.request('/api/envelopes', { method: 'POST', json: { title, message: 'Please sign by Friday.' } }), 201)
}

export async function upload(t: TestApp, u: SignedInUser, envelopeId: string, bytes: Uint8Array, filename = 'lease.pdf', type = 'application/pdf') {
  const form = new FormData()
  form.set('file', new File([new Uint8Array(bytes)], filename, { type }))
  // Not u.request: it forces Content-Type JSON; fetch must set the multipart boundary itself.
  return t.request(`/api/envelopes/${envelopeId}/documents`, { method: 'POST', body: form, headers: { cookie: u.jar.header(), 'x-csrf-token': u.csrf } })
}

export async function uploadFixture(t: TestApp, u: SignedInUser, envelopeId: string, name: FixtureName = 'simple'): Promise<DocumentInfo> {
  return json<DocumentInfo>(await upload(t, u, envelopeId, await readFixture(name), `${name}.pdf`), 201)
}

export async function putRecipients(u: SignedInUser, envelopeId: string, recipients: RecipientInput[]): Promise<Envelope> {
  return json<Envelope>(await u.request(`/api/envelopes/${envelopeId}/recipients`, { method: 'PUT', json: { recipients } }), 200)
}

export async function putFields(u: SignedInUser, envelopeId: string, fields: FieldInput[]): Promise<Envelope> {
  return json<Envelope>(await u.request(`/api/envelopes/${envelopeId}/fields`, { method: 'PUT', json: { fields } }), 200)
}

export interface ReadyEnvelope { envelope: Envelope; doc: DocumentInfo }

/**
 * A draft with one document, the given recipients, and for every signer a signature field plus a
 * name, date_signed, text and checkbox field (so stamping covers every kind).
 */
export async function readyDraft(t: TestApp, u: SignedInUser, recipients: RecipientInput[], opts: { title?: string; extraFields?: boolean } = {}): Promise<ReadyEnvelope> {
  const env = await createDraft(u, opts.title)
  const doc = await uploadFixture(t, u, env.id)
  const withRecipients = await putRecipients(u, env.id, recipients)
  const fields: FieldInput[] = []
  let y = 60
  for (const r of withRecipients.recipients.filter((x) => x.role === 'signer')) {
    fields.push({ recipientId: r.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y, w: 180, h: 48 })
    if (opts.extraFields !== false) {
      fields.push({ recipientId: r.id, documentId: doc.id, kind: 'name', page: 0, x: 280, y, w: 160, h: 20 })
      fields.push({ recipientId: r.id, documentId: doc.id, kind: 'date_signed', page: 0, x: 280, y: y + 24, w: 160, h: 20 })
      fields.push({ recipientId: r.id, documentId: doc.id, kind: 'text', page: 0, x: 72, y: y + 56, w: 200, h: 20, required: false, label: 'Notes' })
      fields.push({ recipientId: r.id, documentId: doc.id, kind: 'checkbox', page: 0, x: 300, y: y + 56, w: 14, h: 14, required: false })
    }
    y += 120
  }
  const envelope = await putFields(u, env.id, fields)
  return { envelope, doc }
}

export async function send(u: SignedInUser, envelopeId: string): Promise<Envelope> {
  return json<Envelope>(await u.request(`/api/envelopes/${envelopeId}/send`, { method: 'POST', json: {} }), 200)
}

/** The path token from the newest mail of `kind` to `to` (meta.links.sign or .download). */
export async function tokenFor(t: TestApp, to: string, kind: 'sign_request' | 'reminder' | 'corrected' | 'completed' = 'sign_request'): Promise<string> {
  const mails = await t.outbox({ kind, to })
  const mail = mails.at(-1)
  expect(mail, `no ${kind} mail to ${to}`).toBeDefined()
  const link = mail!.meta.links.sign ?? mail!.meta.links.download
  expect(link).toBeDefined()
  return link!.split('/sign/')[1]!
}

/** Signer-side request: Origin header comes from t.request; JSON body optional. */
export function signer(t: TestApp, token: string, path = '', init: { method?: string; json?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = {}
  if (init.json !== undefined) headers['content-type'] = 'application/json'
  if (init.cookie) headers.cookie = init.cookie
  return t.request(`/api/sign/${token}${path}`, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers,
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  })
}

/** Mark an account's email as confirmed (as the verification link would). */
export async function verifyEmail(t: TestApp, userId: string): Promise<void> {
  await t.deps.db.update(users).set({ emailVerifiedAt: t.clock() }).where(eq(users.id, userId))
}
