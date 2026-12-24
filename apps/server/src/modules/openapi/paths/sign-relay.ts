import { z } from 'zod'
import type { ApiFragment } from '../types'

// "Sign on your phone" relay (task #236): carries one end-to-end encrypted signature drawing from a phone to the
// desktop that showed the QR code. The AES-GCM key lives only in the QR link's URL fragment, never on the server.

const pairParam = { id: { description: 'Pair id from the create call (also in the QR link).', example: 'Jx3v0b8m2kQ1yZr7c9wA4g' } }

export const signRelayFragment: ApiFragment = {
  operations: [
    {
      method: 'post', path: '/api/sign-relay', tag: 'Signing', auth: 'public',
      summary: 'Start a phone signature handoff',
      description: 'Creates a pair that lives 10 minutes in memory (no database row). The desktop makes a random write token, sends only its SHA-256 here, and puts pairId plus the write token and its own AES-GCM key (both in the URL fragment) into the QR code; it keeps readToken to itself. Rate-limited per IP, with a cap on live pairs per IP (429); 503 when too many pairs are live overall.',
      body: { json: 'SignRelayCreate' },
      responses: { 201: { json: 'SignRelayPair', description: 'The new pair.' } },
      errors: ['bad_request', 'rate_limited', 'service_unavailable'],
    },
    {
      method: 'put', path: '/api/sign-relay/:id', tag: 'Signing', auth: 'public', params: pairParam,
      summary: 'Upload the encrypted drawing (phone)',
      description: 'Send the write token from the QR link\'s fragment in the X-Relay-Write-Token header; the server compares its SHA-256 with the hash given at create. The pair, token and size are checked before the body is read (404 for an unknown pair or wrong token). Body: application/octet-stream, the 12-byte IV followed by the AES-GCM ciphertext of the signature PNG, at most 256 KB, including chunked uploads. Accepted once per pair; 503 when the relay\'s total stored bytes are at their limit.',
      responses: { 204: { empty: 'Stored until the desktop reads it.' } },
      errors: ['bad_request', 'payload_too_large', 'conflict', 'rate_limited', 'service_unavailable'],
    },
    {
      method: 'get', path: '/api/sign-relay/:id', tag: 'Signing', auth: 'public', params: pairParam,
      summary: 'Poll for the drawing (desktop)',
      description: 'Send the pair\'s readToken in the X-Relay-Token header. 204 while the phone has not sent anything; 200 with the encrypted bytes exactly once, after which the pair is deleted. 404 once expired, consumed, or with a wrong token.',
      responses: {
        200: { file: { contentType: 'application/octet-stream', description: 'IV (12 bytes) + AES-GCM ciphertext.' } },
        204: { empty: 'Nothing yet; poll again.' },
      },
      errors: ['rate_limited'],
    },
  ],
  requestSchemas: {
    SignRelayCreate: z.object({
      writeHash: z.string().regex(/^[0-9a-fA-F]{64}$/).describe('Lowercase hex SHA-256 of the write token the desktop put in the QR link\'s fragment.'),
    }),
  },
  responseSchemas: {
    SignRelayPair: z.object({
      pairId: z.string(),
      readToken: z.string().describe('Secret for GET; never put it in the QR code.'),
      expiresAt: z.string().describe('ISO 8601 time.'),
    }),
  },
}
