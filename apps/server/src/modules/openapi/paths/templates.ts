import type { ApiFragment, OperationSpec } from '../types'

// /api/templates: personal templates with roles. Community code; all schemas are community components.

const OWN = 'Only the creator of a template can access it; other ids return 404.'
const docParams = { docId: { description: 'Template document id.' } }

const templateOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/templates', tag: 'Templates', auth: 'user',
    summary: 'List templates',
    description: 'The caller\'s templates in the active workspace (for an API key: the key\'s workspace), most recently updated first. Not paginated.',
    responses: { 200: { json: 'TemplateList', description: 'Template summaries with their roles.' } },
  },
  {
    method: 'post', path: '/api/templates', tag: 'Templates', auth: 'user',
    summary: 'Create a template',
    description: 'Creates an empty template, or, with fromEnvelopeId, copies the documents and fields of an envelope you can read and turns its recipients into roles (Signer 1, CC 1, …). Names, emails and field values are not copied. The plan\'s templates limit applies.',
    body: { json: 'CreateTemplateRequest' },
    responses: { 201: { json: 'Template', description: 'The new template.' } },
    errors: ['forbidden', 'not_found', 'quota_exceeded'],
  },
  {
    method: 'get', path: '/api/templates/:id', tag: 'Templates', auth: 'user',
    summary: 'Get a template',
    description: `The template with its documents, roles and fields. ${OWN}`,
    responses: { 200: { json: 'Template', description: 'The template.' } },
  },
  {
    method: 'patch', path: '/api/templates/:id', tag: 'Templates', auth: 'user',
    summary: 'Update a template',
    description: 'Changes the title, subject, message or expiry. Omitted fields keep their value.',
    body: { json: 'UpdateTemplateRequest' },
    responses: { 200: { json: 'Template', description: 'The updated template.' } },
    errors: ['forbidden'],
  },
  {
    method: 'delete', path: '/api/templates/:id', tag: 'Templates', auth: 'user',
    summary: 'Delete a template',
    description: 'Deletes the template with its documents, roles and fields. Envelopes created from it are not affected.',
    responses: { 204: { empty: 'Deleted.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/templates/:id/documents', tag: 'Templates', auth: 'user',
    summary: 'Upload a PDF to a template',
    description: 'One PDF per request, appended after existing documents; at most 20 per template. Encrypted or malformed PDFs are rejected.',
    body: { multipart: { field: 'file', accept: ['application/pdf'], description: 'The PDF file (at most MAX_UPLOAD_MB, default 25 MB).' } },
    responses: { 201: { json: 'DocumentInfo', description: 'The stored document with page geometry and SHA-256.' } },
    errors: ['forbidden', 'validation_failed', 'payload_too_large', 'unsupported_media_type', 'pdf_invalid', 'pdf_encrypted'],
  },
  {
    method: 'patch', path: '/api/templates/:id/documents/:docId', tag: 'Templates', auth: 'user',
    summary: 'Rename or reorder a template document',
    description: 'Positions are renumbered 0..n-1.',
    params: docParams,
    body: { json: 'UpdateDocumentRequest' },
    responses: { 200: { json: 'Template', description: 'The updated template.' } },
    errors: ['forbidden'],
  },
  {
    method: 'delete', path: '/api/templates/:id/documents/:docId', tag: 'Templates', auth: 'user',
    summary: 'Remove a template document',
    description: 'Also deletes the fields placed on it.',
    params: docParams,
    responses: { 200: { json: 'Template', description: 'The updated template.' } },
    errors: ['forbidden'],
  },
  {
    method: 'get', path: '/api/templates/:id/documents/:docId/file', tag: 'Templates', auth: 'user',
    summary: 'Download a template document',
    description: 'The uploaded bytes, unchanged. Every download is checked against its recorded SHA-256 first; bytes that no longer match are never served (500 integrity_failed).',
    params: docParams,
    responses: { 200: { pdf: 'Original PDF (Content-Disposition: attachment).' } },
    errors: ['integrity_failed'],
  },
  {
    method: 'put', path: '/api/templates/:id/roles', tag: 'Templates', auth: 'user',
    summary: 'Replace the role list',
    description: 'Full replace: items with an id update that role, items without one are created, roles left out are deleted together with their fields. Changing a signer role to cc also deletes its fields. Role names are unique (case-insensitive).',
    body: { json: 'PutTemplateRolesRequest' },
    responses: { 200: { json: 'Template', description: 'The updated template; new roles carry their ids.' } },
    errors: ['forbidden'],
  },
  {
    method: 'put', path: '/api/templates/:id/fields', tag: 'Templates', auth: 'user',
    summary: 'Replace the template field list',
    description: 'Full replace with the same id semantics as roles. Every field belongs to a signer role of this template and lies within its page: x, y, w, h are PDF points from the top-left of the displayed page (page is 0-based).',
    body: { json: 'PutTemplateFieldsRequest' },
    responses: { 200: { json: 'Template', description: 'The updated template.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/templates/:id/envelopes', tag: 'Templates', auth: 'user',
    summary: 'Create an envelope from a template',
    description: 'Creates an envelope in the template\'s workspace with one person per role (every role must be assigned). Title, subject, message and expiry default to the template\'s. The template needs at least one document and one role. With send=true it is sent immediately, with the same checks as POST /api/envelopes/{id}/send. If any step fails, no envelope is left behind.',
    body: { json: 'CreateEnvelopeFromTemplateRequest' },
    responses: { 201: { json: 'Envelope', description: 'The new envelope (draft, or sent when send=true).' } },
    errors: ['forbidden', 'invalid_state', 'send_blocked', 'quota_exceeded'],
  },
]

export const templatesFragment: ApiFragment = { operations: templateOperations }
