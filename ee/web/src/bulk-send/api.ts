import type {
  BulkSend, BulkSendList, BulkSendRowStatus, BulkSendRowsPage, BulkSendValidation, Template, TemplateSummary,
} from '@quillsign/core'
import { api, seg } from './community'

// Bulk send REST client (decision commercial:bulk-send-api; types in @quillsign/core api/bulk-send.ts).

export interface BulkSendUpload {
  templateId: string
  file: File
  title?: string
  subject?: string
  message?: string
}

function uploadForm({ templateId, file, title, subject, message }: BulkSendUpload): FormData {
  const form = new FormData()
  form.append('templateId', templateId)
  form.append('file', file, file.name)
  if (title?.trim()) form.append('title', title.trim())
  if (subject?.trim()) form.append('subject', subject.trim())
  if (message?.trim()) form.append('message', message.trim())
  return form
}

export const validateBulkSend = (input: BulkSendUpload) =>
  api.post<BulkSendValidation>('/ee/bulk-sends/validate', uploadForm({ templateId: input.templateId, file: input.file }))
export const createBulkSend = (input: BulkSendUpload) => api.post<BulkSend>('/ee/bulk-sends', uploadForm(input))
export const listBulkSends = (cursor?: string, limit = 20) =>
  api.get<BulkSendList>('/ee/bulk-sends', { query: { cursor, limit } })
export const getBulkSend = (id: string) => api.get<BulkSend>(`/ee/bulk-sends/${seg(id)}`)
export const listBulkSendRows = (id: string, q: { status?: BulkSendRowStatus; cursor?: string; limit?: number } = {}) =>
  api.get<BulkSendRowsPage>(`/ee/bulk-sends/${seg(id)}/rows`, { query: q })
export const cancelBulkSend = (id: string) => api.post<BulkSend>(`/ee/bulk-sends/${seg(id)}/cancel`)
export const resumeBulkSend = (id: string) => api.post<BulkSend>(`/ee/bulk-sends/${seg(id)}/resume`)

// Templates (community API, decision backend:templates-api): only what the picker needs.
export const listTemplates = () => api.get<{ items: TemplateSummary[] }>('/templates')
export const getTemplate = (id: string) => api.get<Template>(`/templates/${seg(id)}`)

export const bulkSendsKey = ['ee', 'bulk-sends'] as const
export const bulkSendKey = (id: string) => [...bulkSendsKey, id] as const
