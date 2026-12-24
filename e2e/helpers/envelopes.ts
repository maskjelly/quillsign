// Create envelopes through the REST API (docs/ARCHITECTURE.md §10.3) so UI tests can start from any state.
//
//   const env = await createEnvelope(sender, { recipients: [{ name: 'Rina Okafor' }, { name: 'Tomas Lind' }] })
//   const link = await signingLink(env.recipients[0].email, { envelopeId: env.id })
import type { DocumentInfo, Envelope, FieldInput, FieldKind, RecipientRole } from '@quillsign/core'
import type { SignedInClient } from './api.ts'
import { uniqueEmail } from './api.ts'
import { fixtureBytes, type FixtureName } from './pdfs.ts'

export interface RecipientSpec {
  name?: string
  /** Default: a unique @example.com address. */
  email?: string
  role?: RecipientRole
  /** Default: 1, 2, 3… in list order when routing is 'sequential', all 1 when 'parallel'. */
  routingOrder?: number
  accessCode?: string
}

export interface FieldSpec {
  /** Index into spec.recipients (must be a signer). */
  recipient: number
  kind: FieldKind
  /** Index into spec.documents (default 0). */
  document?: number
  /** 0-based page (default 0). Display-space points, top-left origin. */
  page?: number
  x: number
  y: number
  w?: number
  h?: number
  required?: boolean
  label?: string
}

export type PdfSpec = FixtureName | { name: string; bytes: Uint8Array }

export interface EnvelopeSpec {
  title?: string
  subject?: string
  message?: string
  expiryDays?: number
  /** Default: ['sample-agreement.pdf']. */
  documents?: PdfSpec[]
  /** Default: one signer. */
  recipients?: RecipientSpec[]
  /** Default 'sequential'. Ignored for recipients with an explicit routingOrder. */
  routing?: 'sequential' | 'parallel'
  /** 'signature' (default): one signature field per signer on the last page of the first document. */
  fields?: 'signature' | 'none' | FieldSpec[]
  /** Default true: POST /send. false leaves a draft. */
  send?: boolean
}

const DEFAULT_SIZE: Record<FieldKind, { w: number; h: number }> = {
  signature: { w: 200, h: 50 },
  initials: { w: 80, h: 40 },
  name: { w: 200, h: 24 },
  email: { w: 220, h: 24 },
  date_signed: { w: 140, h: 24 },
  text: { w: 200, h: 24 },
  checkbox: { w: 20, h: 20 },
}

const SAMPLE_NAMES = ['Rina Okafor', 'Tomas Lind', 'Mei Takahashi', 'Jonah Pereira', 'Lucia Moreau', 'Sam Adeyemi']

/**
 * Where the default signature field for the i-th signer goes on a page: two columns above the bottom margin,
 * matching the signature lines of e2e/fixtures/sample-agreement.pdf for the first two signers.
 */
export function defaultSignatureBox(i: number, page: { width: number; height: number }) {
  const { w, h } = DEFAULT_SIZE.signature
  const col = i % 2
  const row = Math.floor(i / 2)
  const x = Math.min(72 + col * 270, page.width - w - 24)
  const y = row === 0 ? page.height - 190 : Math.max(24, page.height - 190 - row * 70)
  return { x: Math.max(0, x), y, w, h }
}

function pdfOf(spec: PdfSpec): { name: string; bytes: Uint8Array } {
  return typeof spec === 'string' ? { name: spec, bytes: fixtureBytes(spec) } : spec
}

/** POST /api/envelopes/:id/documents (multipart). */
export async function uploadDocument(client: SignedInClient, envelopeId: string, pdf: PdfSpec): Promise<DocumentInfo> {
  const { name, bytes } = pdfOf(pdf)
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), name)
  return client.request<DocumentInfo>('POST', `/api/envelopes/${envelopeId}/documents`, { body: form })
}

/** Create (and by default send) an envelope. Returns the Envelope as the API last returned it. */
export async function createEnvelope(client: SignedInClient, spec: EnvelopeSpec = {}): Promise<Envelope> {
  const routing = spec.routing ?? 'sequential'
  let env = await client.post<Envelope>('/api/envelopes', {
    title: spec.title ?? 'Consulting Services Agreement',
    ...(spec.subject !== undefined && { subject: spec.subject }),
    ...(spec.message !== undefined && { message: spec.message }),
    ...(spec.expiryDays !== undefined && { expiryDays: spec.expiryDays }),
  })

  const docs: DocumentInfo[] = []
  for (const pdf of spec.documents ?? ['sample-agreement.pdf']) docs.push(await uploadDocument(client, env.id, pdf))

  const recipients = spec.recipients ?? [{}]
  const emails = recipients.map((r, i) => (r.email ?? uniqueEmail(`signer${i + 1}`)).toLowerCase())
  env = await client.put<Envelope>(`/api/envelopes/${env.id}/recipients`, {
    recipients: recipients.map((r, i) => ({
      name: r.name ?? SAMPLE_NAMES[i % SAMPLE_NAMES.length],
      email: emails[i],
      role: r.role ?? 'signer',
      routingOrder: r.routingOrder ?? (routing === 'sequential' ? i + 1 : 1),
      ...(r.accessCode !== undefined && { accessCode: r.accessCode }),
    })),
  })
  // Map spec index -> created recipient by email (do not rely on the response order).
  const created = emails.map((email) => {
    const r = env.recipients.find((x) => x.email === email)
    if (!r) throw new Error(`recipient ${email} missing from the API response`)
    return r
  })
  const recipientId = (i: number) => {
    const r = created[i]
    if (!r) throw new Error(`field references recipient ${i}, but only ${created.length} exist`)
    return r.id
  }

  const fieldsSpec = spec.fields ?? 'signature'
  let fields: FieldInput[] = []
  if (fieldsSpec === 'signature' && docs[0]) {
    const doc = docs[0]
    const page = doc.pageCount - 1
    const info = doc.pages[page]
    if (!info) throw new Error(`document ${doc.id} has no page ${page}`)
    fields = created
      .filter((r) => r.role === 'signer')
      .map((r, i) => ({ recipientId: r.id, documentId: doc.id, kind: 'signature', page, ...defaultSignatureBox(i, info), required: true }))
  } else if (Array.isArray(fieldsSpec)) {
    fields = fieldsSpec.map((f) => {
      const doc = docs[f.document ?? 0]
      if (!doc) throw new Error(`field references document ${f.document ?? 0}, but only ${docs.length} were uploaded`)
      return {
        recipientId: recipientId(f.recipient),
        documentId: doc.id,
        kind: f.kind,
        page: f.page ?? 0,
        x: f.x,
        y: f.y,
        w: f.w ?? DEFAULT_SIZE[f.kind].w,
        h: f.h ?? DEFAULT_SIZE[f.kind].h,
        required: f.required ?? f.kind !== 'checkbox',
        ...(f.label !== undefined && { label: f.label }),
      }
    })
  }
  if (fields.length) env = await client.put<Envelope>(`/api/envelopes/${env.id}/fields`, { fields })

  if (spec.send ?? true) env = await client.post<Envelope>(`/api/envelopes/${env.id}/send`, {})
  return env
}
