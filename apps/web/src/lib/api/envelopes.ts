import type {
  AuditTrail, CorrectRecipientRequest, CreateEnvelopeRequest, DocumentInfo, Envelope, EnvelopeSummary,
  ListEnvelopesQuery, Paginated, PutFieldsRequest, PutRecipientsRequest, Recipient, SendEnvelopeRequest,
  SignLinkResponse, UpdateDocumentRequest, UpdateEnvelopeRequest, VoidEnvelopeRequest,
} from '@quillsign/core'
import { api, buildUrl, seg } from './client'

// docs/ARCHITECTURE.md §10.4 (sender). Downloads are plain links (cookie auth), see *Url helpers.
const base = (id: string) => `/envelopes/${seg(id)}`

export const listEnvelopes = (query: ListEnvelopesQuery = {}) =>
  api.get<Paginated<EnvelopeSummary>>('/envelopes', { query: { ...query } })
export const createEnvelope = (body: CreateEnvelopeRequest) => api.post<Envelope>('/envelopes', body)
export const getEnvelope = (id: string) => api.get<Envelope>(base(id))
export const updateEnvelope = (id: string, body: UpdateEnvelopeRequest) => api.patch<Envelope>(base(id), body)
export const deleteEnvelope = (id: string) => api.del(base(id))

export function uploadDocument(id: string, file: Blob, filename: string) {
  const form = new FormData()
  form.append('file', file, filename)
  return api.post<DocumentInfo>(`${base(id)}/documents`, form)
}
export const updateDocument = (id: string, docId: string, body: UpdateDocumentRequest) =>
  api.patch<Envelope>(`${base(id)}/documents/${seg(docId)}`, body)
export const deleteDocument = (id: string, docId: string) => api.del<Envelope>(`${base(id)}/documents/${seg(docId)}`)
/** The original as a download: audited as document.downloaded once the envelope is sent. Use for Download links only. */
export const documentFileUrl = (id: string, docId: string) => buildUrl(`${base(id)}/documents/${seg(docId)}/file`)
/** The original for on-screen rendering (page thumbnails): same authz, never audited. */
export const documentPreviewUrl = (id: string, docId: string) => buildUrl(`${base(id)}/documents/${seg(docId)}/preview`)

export const putRecipients = (id: string, body: PutRecipientsRequest) => api.put<Envelope>(`${base(id)}/recipients`, body)
export const putFields = (id: string, body: PutFieldsRequest) => api.put<Envelope>(`${base(id)}/fields`, body)
export const sendEnvelope = (id: string, body: SendEnvelopeRequest = {}) => api.post<Envelope>(`${base(id)}/send`, body)
export const voidEnvelope = (id: string, body: VoidEnvelopeRequest) => api.post<Envelope>(`${base(id)}/void`, body)
export const correctRecipient = (id: string, recipientId: string, body: CorrectRecipientRequest) =>
  api.patch<Envelope>(`${base(id)}/recipients/${seg(recipientId)}`, body)
export const remindRecipient = (id: string, recipientId: string) =>
  api.post<Recipient>(`${base(id)}/recipients/${seg(recipientId)}/remind`, {})
export const getSignLink = (id: string) => api.post<SignLinkResponse>(`${base(id)}/sign-link`, {})

export const completedPdfUrl = (id: string) => buildUrl(`${base(id)}/completed`)
export const certificatePdfUrl = (id: string) => buildUrl(`${base(id)}/certificate`)
export const getAuditTrail = (id: string) => api.get<AuditTrail>(`${base(id)}/audit`)
