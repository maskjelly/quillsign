import type { DocumentInfo, Envelope, Field, FieldKind, RecipientDelivery, RecipientRole } from '@quillsign/core'

// Client-side draft model of the envelope builder. Rows carry a stable client `key` (equal to the
// server id once saved) so React keys, selection and field->recipient links survive the moment a new
// row receives its server id. Recipients/fields are saved by full-replace PUT (ARCHITECTURE §10.4).

export interface DraftMeta {
  title: string
  subject: string
  message: string
  expiryDays: number
}

export interface DraftRecipient {
  key: string
  id?: string
  name: string
  email: string
  role: RecipientRole
  routingOrder: number
  colorIndex: number
  hasAccessCode: boolean
  /** Pending access-code change: undefined = keep, null = remove, string = set. */
  accessCode?: string | null
  /** ee embedded signing: 'embedded' signers sign inside the sender's app (never emailed). Set by its own endpoint, not the recipients PUT. */
  delivery?: RecipientDelivery
}

export interface DraftField {
  key: string
  id?: string
  recipientKey: string
  documentId: string
  kind: FieldKind
  page: number
  x: number
  y: number
  w: number
  h: number
  required: boolean
  label: string | null
  fontSize: number | null
}

export interface DraftState {
  envelopeId: string
  meta: DraftMeta
  documents: DocumentInfo[]
  recipients: DraftRecipient[]
  fields: DraftField[]
}

export const tempKey = () => `tmp_${crypto.randomUUID()}`

export function draftFromEnvelope(env: Envelope): DraftState {
  return {
    envelopeId: env.id,
    meta: { title: env.title, subject: env.subject ?? '', message: env.message ?? '', expiryDays: env.expiryDays },
    documents: [...env.documents].sort((a, b) => a.position - b.position),
    recipients: [...env.recipients]
      .sort((a, b) => a.routingOrder - b.routingOrder)
      .map((r) => ({
        key: r.id,
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        routingOrder: r.routingOrder,
        colorIndex: r.colorIndex,
        hasAccessCode: r.hasAccessCode,
        delivery: r.delivery ?? 'email',
      })),
    fields: env.fields.map(fieldFromServer),
  }
}

export function fieldFromServer(f: Field): DraftField {
  return {
    key: f.id,
    id: f.id,
    recipientKey: f.recipientId,
    documentId: f.documentId,
    kind: f.kind,
    page: f.page,
    x: f.x,
    y: f.y,
    w: f.w,
    h: f.h,
    required: f.required,
    label: f.label,
    fontSize: f.fontSize,
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const isValidEmail = (email: string) => EMAIL_RE.test(email.trim())
export const isCompleteRecipient = (r: DraftRecipient) => r.name.trim().length > 0 && isValidEmail(r.email)

/** Signers only, in routing order. */
export const signersOf = (rs: DraftRecipient[]) => rs.filter((r) => r.role === 'signer')

/** True when an earlier recipient already uses this colour slot (more than 8 recipients): dashed. */
export function isCycledColor(rs: DraftRecipient[], key: string): boolean {
  const signers = signersOf(rs)
  const i = signers.findIndex((r) => r.key === key)
  if (i < 0) return false
  const color = signers[i]!.colorIndex
  return signers.slice(0, i).some((r) => r.colorIndex === color)
}

/** Draft fields as API Field objects (for read-only previews). */
export function previewFields(state: DraftState): Field[] {
  const idOf = new Map(state.recipients.map((r) => [r.key, r.id ?? r.key]))
  return state.fields.map((f) => ({
    id: f.key,
    recipientId: idOf.get(f.recipientKey) ?? f.recipientKey,
    documentId: f.documentId,
    kind: f.kind,
    page: f.page,
    x: f.x,
    y: f.y,
    w: f.w,
    h: f.h,
    required: f.required,
    label: f.label,
    fontSize: f.fontSize,
    value: null,
    signatureId: null,
  }))
}
