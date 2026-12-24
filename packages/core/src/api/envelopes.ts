import type { UserRef } from './auth'
import type {
  EnvelopeStatus, FieldKind, Id, IsoDateTime, PageInfo, RecipientRole, RecipientStatus, Sha256Hex,
} from './common'

// ---- envelopes (docs/ARCHITECTURE.md §10.4, §11) ----
// Binary reads of an original (application/pdf, no JSON type):
//   GET /api/envelopes/:id/documents/:docId/file     download (attachment); audited as document.downloaded once sent
//   GET /api/envelopes/:id/documents/:docId/preview  on-screen rendering (inline); same authz, never audited
export interface DocumentInfo {
  id: Id; filename: string; position: number; sizeBytes: number; sha256: Sha256Hex
  pageCount: number; pages: PageInfo[]; createdAt: IsoDateTime
}
export interface Recipient {
  id: Id; name: string; email: string; role: RecipientRole; routingOrder: number; status: RecipientStatus
  colorIndex: number                   // 0..7, stable; maps to --qs-recipient-{colorIndex+1}-*
  hasAccessCode: boolean; accessCodeLocked: boolean
  invitedAt: IsoDateTime | null; viewedAt: IsoDateTime | null; signedAt: IsoDateTime | null
  declinedAt: IsoDateTime | null; declineReason: string | null
  /** How the signer gets their link. 'embedded' (ee): signs inside the sender's app, never emailed a signing link. Absent = 'email'. */
  delivery?: RecipientDelivery
}
export type RecipientDelivery = 'email' | 'embedded'
export interface Field {
  id: Id; recipientId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number      // display-space points, page 0-based
  required: boolean; label: string | null; fontSize: number | null
  value: string | null                 // filled after the recipient signed (checkbox: 'true'|'false')
  signatureId: Id | null               // for signature/initials after signing
}
export interface EnvelopeSummary {
  id: Id; title: string; status: EnvelopeStatus
  createdAt: IsoDateTime; updatedAt: IsoDateTime; sentAt: IsoDateTime | null; completedAt: IsoDateTime | null
  expiresAt: IsoDateTime | null
  sender: UserRef
  recipients: Pick<Recipient, 'id' | 'name' | 'email' | 'role' | 'status' | 'routingOrder' | 'colorIndex'>[]
  actionRequired: boolean              // current user is a signer whose turn it is
}
export interface Envelope extends EnvelopeSummary {
  subject: string | null; message: string | null; expiryDays: number
  voidedAt: IsoDateTime | null; voidReason: string | null; declinedAt: IsoDateTime | null; expiredAt: IsoDateTime | null
  documents: DocumentInfo[]; recipients: Recipient[]; fields: Field[]
  completedSha256: Sha256Hex | null
  signatures: { id: Id; recipientId: Id; kind: 'signature' | 'initials'; imageDataUrl: string }[]  // after signing
  /** Set while a fully signed envelope cannot complete and retrying will not help (task #117); else null/absent. */
  completionProblem?: CompletionProblem | null
}
/**
 * Why a fully signed envelope stays `sent`: 'unrenderable' = a document's form fields cannot be flattened (void
 * and resend a flattened copy); 'integrity' = stored files failed verification (operator); 'gave_up' = every
 * automatic attempt failed (operator).
 */
export interface CompletionProblem {
  reason: 'unrenderable' | 'integrity' | 'gave_up'
  message: string                      // plain language, safe to show the sender
  documentId: Id | null                // 'unrenderable': the document at fault
  since: IsoDateTime
}
export interface CreateEnvelopeRequest { title: string; subject?: string | null; message?: string | null; expiryDays?: number }
export interface UpdateEnvelopeRequest { title?: string; subject?: string | null; message?: string | null; expiryDays?: number }
export interface UpdateDocumentRequest { filename?: string; position?: number }
export interface RecipientInput {
  id?: Id; name: string; email: string; role: RecipientRole; routingOrder: number
  colorIndex?: number                  // optional; server assigns on create, keeps on update
  accessCode?: string | null          // undefined = keep, null = remove, string = set (4..32 chars)
}
export interface PutRecipientsRequest { recipients: RecipientInput[] }   // 1..(signers_per_envelope limit)
export interface FieldInput {
  id?: Id; recipientId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number
  required?: boolean; label?: string | null; fontSize?: number | null
}
export interface PutFieldsRequest { fields: FieldInput[] }                // max 500
export interface SendEnvelopeRequest { subject?: string | null; message?: string | null }
export interface VoidEnvelopeRequest { reason: string }
export interface CorrectRecipientRequest { name?: string; email?: string; accessCode?: string | null }
export interface SignLinkResponse { url: string }
export type SendProblem =
  | { code: 'no_documents' }
  | { code: 'no_signers' }
  | { code: 'signer_without_signature_field'; recipientId: Id }
  | { code: 'field_out_of_bounds'; fieldId: Id }
  | { code: 'too_many_pages'; limit: number; pages: number }
  | { code: 'too_many_signers'; limit: number; signers: number }
  | { code: 'email_not_verified' }
export type EnvelopeListView = 'action_required' | 'waiting' | 'completed' | 'drafts' | 'closed' | 'all'
export interface ListEnvelopesQuery {
  view?: EnvelopeListView
  q?: string; cursor?: string; limit?: number
  /** ISO date or date-time; only envelopes sent at or after it (drafts never match). */
  sentAfter?: string
  /** 'me' = sent by the caller, 'others' = sent by anyone else in the workspace, or a user id. Narrows what the caller may see; never widens it. */
  sender?: string
}
