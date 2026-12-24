import type { Hono } from 'hono'
import type { AppEnv } from '../../platform/context'
import { requestMeta, userActor } from '../audit/service'
import { loadEnvelopeFor, requireAuth } from '../auth/middleware'
import { readVerifiedForServing } from '../files/integrity'
import { findDocument } from './documents'
import { expireIfDue } from './service'

// Sender-side on-screen preview of an original document (task #106, docs/ARCHITECTURE.md §10.4, §11).
//
// GET /api/envelopes/:id/documents/:docId/file is the *download*: once the envelope is sent it writes a
// `document.downloaded` audit event, which is legal evidence. The web app only needs the bytes to draw
// page thumbnails, and a page visit is not a download, so this route serves the same original with the
// same authorization (loadEnvelopeFor 'read': foreign ids -> 404) but records nothing in the audit trail.
// It is inline (not an attachment) and never cached outside the user's browser session.

/** Content-Disposition for inline display: ASCII fallback plus RFC 5987 UTF-8 filename. */
function inlineDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

export function registerDocumentPreviewRoute(r: Hono<AppEnv>) {
  r.get('/:id/documents/:docId/preview', async (c) => {
    const deps = c.get('deps')
    const env = await expireIfDue(deps, await loadEnvelopeFor(c, c.req.param('id'), 'read'))
    const doc = await findDocument(deps, env.id, c.req.param('docId'))
    const { bytes } = await readVerifiedForServing(deps, doc.fileId, { expectSha256: doc.sha256 }, {
      workspaceId: env.workspaceId, envelopeId: env.id, file: 'original', documentId: doc.id, filename: doc.filename,
      channel: 'sender_preview', actor: userActor(requireAuth(c)), meta: requestMeta(c),
    })
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': inlineDisposition(doc.filename),
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
      },
    })
  })
}
