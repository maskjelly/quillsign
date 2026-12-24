import type {
  CreateEnvelopeFromTemplateRequest, CreateTemplateRequest, DocumentInfo, Envelope, PutTemplateFieldsRequest,
  PutTemplateRolesRequest, Template, TemplateSummary, UpdateDocumentRequest, UpdateTemplateRequest,
} from '@quillsign/core'
import { api, buildUrl, seg } from '../../lib/api'

// Personal templates (docs/ARCHITECTURE.md §10.10, decision backend:templates-api).
const base = (id: string) => `/templates/${seg(id)}`

export const listTemplates = () => api.get<{ items: TemplateSummary[] }>('/templates')
export const createTemplate = (body: CreateTemplateRequest) => api.post<Template>('/templates', body)
export const getTemplate = (id: string) => api.get<Template>(base(id))
export const updateTemplate = (id: string, body: UpdateTemplateRequest) => api.patch<Template>(base(id), body)
export const deleteTemplate = (id: string) => api.del(base(id))

export function uploadTemplateDocument(id: string, file: Blob, filename: string) {
  const form = new FormData()
  form.append('file', file, filename)
  return api.post<DocumentInfo>(`${base(id)}/documents`, form)
}
export const updateTemplateDocument = (id: string, docId: string, body: UpdateDocumentRequest) =>
  api.patch<Template>(`${base(id)}/documents/${seg(docId)}`, body)
export const deleteTemplateDocument = (id: string, docId: string) => api.del<Template>(`${base(id)}/documents/${seg(docId)}`)
export const templateDocumentUrl = (id: string, docId: string) => buildUrl(`${base(id)}/documents/${seg(docId)}/file`)

export const putTemplateRoles = (id: string, body: PutTemplateRolesRequest) => api.put<Template>(`${base(id)}/roles`, body)
export const putTemplateFields = (id: string, body: PutTemplateFieldsRequest) => api.put<Template>(`${base(id)}/fields`, body)

export const createEnvelopeFromTemplate = (id: string, body: CreateEnvelopeFromTemplateRequest) =>
  api.post<Envelope>(`${base(id)}/envelopes`, body)
