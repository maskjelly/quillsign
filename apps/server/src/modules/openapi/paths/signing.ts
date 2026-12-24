import type { OperationSpec } from '../types'

// Signer endpoints (docs/ARCHITECTURE.md §10.5). The token in the path is the credential: it comes from the
// emailed signing link (`${APP_URL}/sign/<token>`) and is scoped to one recipient of one envelope.
// Rate limited to 120 requests per minute per IP; responses are never cached.

const SIGNER_ERRORS = ['token_invalid', 'token_expired', 'envelope_closed', 'access_code_required', 'access_code_locked', 'rate_limited'] as const

export const signingOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/sign/:token', tag: 'Signing', auth: 'token',
    summary: 'Open a signing session',
    description: 'What the recipient sees: envelope, documents, fields, disclosure and what to do next (state). The first view by an invited recipient is audited as recipient.viewed. Closed envelopes return a view whose state explains why, without documents.',
    responses: { 200: { json: 'SignerView', description: 'The signer view.' } },
    errors: [...SIGNER_ERRORS],
  },
  {
    method: 'post', path: '/api/sign/:token/access-code', tag: 'Signing', auth: 'token',
    summary: 'Enter the access code',
    description: 'For recipients the sender protected with an access code. Sets the qs_signer cookie on success. Wrong codes return 403 access_code_required with details.attemptsLeft; after too many the link locks (423) until the sender unlocks it.',
    body: { json: 'AccessCodeRequest' },
    responses: { 200: { json: 'SignerView', description: 'Unlocked signer view.' } },
    errors: [...SIGNER_ERRORS],
  },
  {
    method: 'get', path: '/api/sign/:token/documents/:docId', tag: 'Signing', auth: 'token',
    summary: 'Download a document to sign',
    description: 'Original PDF bytes while the envelope is out for signature. Every download is checked against its recorded SHA-256 first; bytes that no longer match are never served (500 integrity_failed, recorded on the audit trail).',
    responses: { 200: { pdf: 'Original PDF.' } },
    errors: [...SIGNER_ERRORS, 'integrity_failed'],
  },
  {
    method: 'post', path: '/api/sign/:token/consent', tag: 'Signing', auth: 'token',
    summary: 'Agree to sign electronically',
    description: 'Records consent to the electronic records disclosure (SignerView.disclosure) with its version and hash.',
    body: { json: 'ConsentRequest' },
    responses: { 200: { json: 'SignerView', description: 'Signer view after consent.' } },
    errors: [...SIGNER_ERRORS, 'invalid_state'],
  },
  {
    method: 'post', path: '/api/sign/:token/submit', tag: 'Signing', auth: 'token',
    summary: 'Sign',
    description: 'Submits every value for the recipient\'s fields plus the adopted signature/initials images in one atomic step. Requires consent and the recipient\'s routing turn. When the last signer signs, the completed PDF and certificate are generated and everyone is emailed. A second submit returns 409 invalid_state.',
    body: { json: 'SubmitSigningRequest' },
    responses: { 200: { json: 'SubmitSigningResponse', description: 'Signed.' } },
    errors: [...SIGNER_ERRORS, 'invalid_state', 'not_your_turn'],
  },
  {
    method: 'post', path: '/api/sign/:token/decline', tag: 'Signing', auth: 'token',
    summary: 'Decline to sign',
    description: 'Declines the whole envelope; the sender is notified with the reason.',
    body: { json: 'DeclineRequest' },
    responses: { 200: { json: 'SignerView', description: 'Signer view after declining.' } },
    errors: [...SIGNER_ERRORS, 'invalid_state', 'not_your_turn'],
  },
  {
    method: 'get', path: '/api/sign/:token/completed', tag: 'Signing', auth: 'token',
    summary: 'Download the completed PDF (signer)',
    description: 'Available once everyone has signed, within the download window. Audited as document.downloaded. Every download is checked against its recorded SHA-256 first; bytes that no longer match are never served (500 integrity_failed, recorded on the audit trail).',
    responses: { 200: { pdf: 'Completed PDF with certificate.' } },
    errors: [...SIGNER_ERRORS, 'invalid_state', 'integrity_failed'],
  },
  {
    method: 'get', path: '/api/sign/:token/certificate', tag: 'Signing', auth: 'token',
    summary: 'Download the certificate (signer)',
    responses: { 200: { pdf: 'Certificate of completion.' } },
    errors: [...SIGNER_ERRORS, 'invalid_state', 'integrity_failed'],
  },
]
