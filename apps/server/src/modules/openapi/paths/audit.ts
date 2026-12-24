import type { OperationSpec } from '../types'

export const auditOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/envelopes/:id/audit', tag: 'Audit', auth: 'user',
    summary: 'Get the audit trail',
    description: 'Every event of the envelope in order. Events are hash-chained (hash = SHA-256 over prevHash and the canonical event); chain.valid reports whether the stored chain is intact.',
    responses: { 200: { json: 'AuditTrail', description: 'Events and chain status.' } },
  },
  {
    method: 'post', path: '/api/verify', tag: 'Verification', auth: 'public',
    summary: 'Verify a document by hash',
    description: 'Tells whether a SHA-256 matches an original, a completed PDF or a certificate issued by this server. Hash the file locally; the file itself is never uploaded. 30 requests per minute per IP.',
    body: { json: 'VerifyRequest' },
    responses: { 200: { json: 'VerifyResult', description: 'Match result (match: "none" when unknown).' } },
    errors: ['rate_limited'],
  },
]
