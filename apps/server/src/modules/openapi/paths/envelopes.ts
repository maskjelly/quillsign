import type { OperationSpec } from '../types'

// Sender endpoints (docs/ARCHITECTURE.md §10.4). Everything except the list/create endpoints is scoped by
// envelope id; ids from workspaces the caller does not belong to return 404 not_found.

const DRAFT_ONLY = 'Only while the envelope is a draft (otherwise 409 invalid_state).'

export const envelopeOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/envelopes', tag: 'Envelopes', auth: 'user',
    summary: 'List envelopes',
    description:
      'Envelopes of the active workspace (for an API key: the key\'s workspace), newest activity first. Paginate with nextCursor. ' +
      'Filters combine: view, q (title or recipient), sentAfter (sent at or after; drafts never match) and sender ' +
      '(me, others or a user id). Filters only narrow what the caller may see: a team member limited to their own envelopes gets none of anyone else\'s.',
    query: 'ListEnvelopesQuery',
    responses: { 200: { json: 'EnvelopeList', description: 'One page of envelope summaries.' } },
  },
  {
    method: 'post', path: '/api/envelopes', tag: 'Envelopes', auth: 'user',
    summary: 'Create a draft envelope',
    description: 'Creates an empty draft. Next: upload documents, set recipients, place fields, then send.',
    body: { json: 'CreateEnvelopeRequest' },
    responses: { 201: { json: 'Envelope', description: 'The new draft.' } },
    errors: ['forbidden'],
  },
  {
    method: 'get', path: '/api/envelopes/:id', tag: 'Envelopes', auth: 'user',
    summary: 'Get an envelope',
    description: 'Full envelope with documents, recipients, fields and (after signing) adopted signatures.',
    responses: { 200: { json: 'Envelope', description: 'The envelope.' } },
  },
  {
    method: 'patch', path: '/api/envelopes/:id', tag: 'Envelopes', auth: 'user',
    summary: 'Update a draft envelope',
    description: DRAFT_ONLY,
    body: { json: 'UpdateEnvelopeRequest' },
    responses: { 200: { json: 'Envelope', description: 'The updated envelope.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'delete', path: '/api/envelopes/:id', tag: 'Envelopes', auth: 'user',
    summary: 'Delete a draft envelope',
    description: `${DRAFT_ONLY} Sent envelopes are voided instead, never deleted.`,
    responses: { 204: { empty: 'Deleted.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'post', path: '/api/envelopes/:id/documents', tag: 'Documents', auth: 'user',
    summary: 'Upload a PDF',
    description: `One PDF per request, appended after existing documents. ${DRAFT_ONLY} Encrypted or malformed PDFs are rejected.`,
    body: { multipart: { field: 'file', accept: ['application/pdf'], description: 'The PDF file (at most MAX_UPLOAD_MB, default 25 MB).' } },
    responses: { 201: { json: 'DocumentInfo', description: 'The stored document with page geometry and SHA-256.' } },
    errors: ['invalid_state', 'forbidden', 'payload_too_large', 'unsupported_media_type', 'pdf_invalid', 'pdf_encrypted'],
  },
  {
    method: 'patch', path: '/api/envelopes/:id/documents/:docId', tag: 'Documents', auth: 'user',
    summary: 'Rename or reorder a document',
    description: `Positions are renumbered 0..n-1. ${DRAFT_ONLY}`,
    body: { json: 'UpdateDocumentRequest' },
    responses: { 200: { json: 'Envelope', description: 'The updated envelope.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'delete', path: '/api/envelopes/:id/documents/:docId', tag: 'Documents', auth: 'user',
    summary: 'Remove a document',
    description: `Also deletes the fields placed on it. ${DRAFT_ONLY}`,
    responses: { 200: { json: 'Envelope', description: 'The updated envelope.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'get', path: '/api/envelopes/:id/documents/:docId/file', tag: 'Downloads', auth: 'user',
    summary: 'Download an original document',
    description: 'The uploaded bytes, unchanged. Downloads after sending are recorded in the audit trail (document.downloaded). Every download is checked against its recorded SHA-256 first; bytes that no longer match are never served (500 integrity_failed, recorded on the audit trail).',
    responses: { 200: { pdf: 'Original PDF (Content-Disposition: attachment).' } },
    errors: ['document_purged', 'integrity_failed'],
  },
  {
    method: 'get', path: '/api/envelopes/:id/documents/:docId/preview', tag: 'Documents', auth: 'user',
    summary: 'Preview an original document',
    description: 'The same bytes as the download, served inline for on-screen rendering. Not audited as a download; an integrity failure (500 integrity_failed) is recorded.',
    responses: { 200: { pdf: 'Original PDF (Content-Disposition: inline).' } },
    errors: ['document_purged', 'integrity_failed'],
  },
  {
    method: 'put', path: '/api/envelopes/:id/recipients', tag: 'Recipients', auth: 'user',
    summary: 'Replace the recipient list',
    description: `Full replace: items with an id update that recipient, items without one are created, recipients left out are deleted together with their fields. Signers in the same routingOrder are invited together; lower orders sign first. ${DRAFT_ONLY}`,
    body: { json: 'PutRecipientsRequest' },
    responses: { 200: { json: 'Envelope', description: 'The updated envelope; new recipients carry their ids.' } },
    errors: ['invalid_state', 'forbidden', 'quota_exceeded'],
  },
  {
    method: 'patch', path: '/api/envelopes/:id/recipients/:rid', tag: 'Recipients', auth: 'user',
    summary: 'Edit or correct one recipient',
    description: 'In a draft this is a plain edit. After sending it is a correction: the recipient\'s existing links stop working and a fresh invitation goes to the (new) address. Signed recipients cannot be corrected.',
    body: { json: 'CorrectRecipientRequest' },
    responses: { 200: { json: 'Envelope', description: 'The updated envelope.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'post', path: '/api/envelopes/:id/recipients/:rid/remind', tag: 'Recipients', auth: 'user',
    summary: 'Send a reminder',
    description: 'Emails the recipient a fresh signing link (earlier links keep working). Only for a signer whose turn it is; at most once per hour per recipient.',
    body: 'none',
    responses: { 200: { json: 'Recipient', description: 'The recipient after the reminder.' } },
    errors: ['invalid_state', 'forbidden', 'rate_limited'],
  },
  {
    method: 'put', path: '/api/envelopes/:id/fields', tag: 'Fields', auth: 'user',
    summary: 'Replace the field list',
    description: `Full replace with the same id semantics as recipients. Every field belongs to a signer of this envelope and lies within its page: x, y, w, h are PDF points from the top-left of the displayed page (page is 0-based). ${DRAFT_ONLY}`,
    body: { json: 'PutFieldsRequest' },
    responses: { 200: { json: 'Envelope', description: 'The updated envelope.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'post', path: '/api/envelopes/:id/send', tag: 'Sending', auth: 'user',
    summary: 'Send for signature',
    description: 'Checks the envelope can be signed (at least one document and signer, every signer has a signature field, fields in bounds, plan limits) and invites the first routing step. On failure the envelope stays a draft and 422 send_blocked lists every SendProblem in error.details.',
    body: { json: 'SendEnvelopeRequest' },
    responses: { 200: { json: 'Envelope', description: 'The envelope, now sent.' } },
    errors: ['invalid_state', 'forbidden', 'send_blocked', 'quota_exceeded'],
  },
  {
    method: 'post', path: '/api/envelopes/:id/void', tag: 'Sending', auth: 'user',
    summary: 'Void a sent envelope',
    description: 'Cancels signing for everyone; links stop working and recipients who were invited are told why.',
    body: { json: 'VoidEnvelopeRequest' },
    responses: { 200: { json: 'Envelope', description: 'The voided envelope.' } },
    errors: ['invalid_state', 'forbidden'],
  },
  {
    method: 'post', path: '/api/envelopes/:id/sign-link', tag: 'Sending', auth: 'user',
    summary: 'Get my own signing link',
    description: 'For a sender who is also a signer whose turn it is (matched by email): returns a fresh signing URL. With an API key this needs the embedded_signing feature; browser sessions need a verified email.',
    body: 'none',
    responses: { 200: { json: 'SignLinkResponse', description: 'A signing URL for the caller.' } },
    errors: ['not_your_turn', 'forbidden'],
  },
  {
    method: 'get', path: '/api/envelopes/:id/completed', tag: 'Downloads', auth: 'user',
    summary: 'Download the completed PDF',
    description: 'All documents with signatures and values stamped, followed by the certificate of completion. Its SHA-256 is Envelope.completedSha256. Every download is checked against its recorded SHA-256 first; bytes that no longer match are never served (500 integrity_failed, recorded on the audit trail).',
    responses: { 200: { pdf: 'Completed PDF.' } },
    errors: ['invalid_state', 'document_purged', 'integrity_failed'],
  },
  {
    method: 'get', path: '/api/envelopes/:id/certificate', tag: 'Downloads', auth: 'user',
    summary: 'Download the certificate of completion',
    description: 'The standalone certificate with document hashes, signer details and the audit event log. Every download is checked against its recorded SHA-256 first; bytes that no longer match are never served (500 integrity_failed, recorded on the audit trail).',
    responses: { 200: { pdf: 'Certificate PDF.' } },
    errors: ['invalid_state', 'document_purged', 'integrity_failed'],
  },
]
