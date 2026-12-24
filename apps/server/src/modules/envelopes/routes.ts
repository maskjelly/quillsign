import type { DocumentInfo, Envelope, EnvelopeSummary, Paginated, Recipient, SignLinkResponse } from '@quillsign/core'
import type { Context } from 'hono'
import type { AppEnv } from '../../platform/context'
import { AppError, invalidState } from '../../platform/errors'
import { recordOrgEventFor } from '../../platform/org-audit'
import { rateLimit } from '../../platform/ratelimit'
import { createRouter } from '../../platform/router'
import { parseJson, parseQuery } from '../../platform/validate'
import { loadEnvelopeFor, requireAuth } from '../auth/middleware'
import { recordEvent, requestMeta, runInTx, userActor } from '../audit/service'
import { readVerifiedForServing } from '../files/integrity'
import { signLink } from '../signing/tokens'
import { addDocument, derivedFilename, deleteDocument, findDocument, pdfResponse, updateDocument } from './documents'
import { putFields } from './fields'
import { listEnvelopes } from './list'
import { registerDocumentPreviewRoute } from './preview'
import { getEnvelopeRow, loadAggregate, type EnvelopeRow } from './load'
import { correctRecipient, issueSenderSignLink, putRecipients, remindRecipient } from './recipients'
import {
  correctRecipientRequestSchema, createEnvelopeRequestSchema, listEnvelopesQuerySchema, putFieldsRequestSchema,
  putRecipientsRequestSchema, sendEnvelopeRequestSchema, updateDocumentRequestSchema, updateEnvelopeRequestSchema,
  voidEnvelopeRequestSchema,
} from '@quillsign/core/api/schemas'
import { toDocumentInfo, toEnvelope, toRecipient } from './serialize'
import { createEnvelope, deleteEnvelope, expireIfDue, sendEnvelope, updateEnvelope, voidEnvelope } from './service'

// /api/envelopes (docs/ARCHITECTURE.md §10.4). Owner: backend-envelopes (task #5).
// Every route authorizes through loadEnvelopeFor (foreign ids -> 404); GET .../audit lives in the audit module.

/** Load + authorize + lazily expire. */
async function envelopeFor(c: Context<AppEnv>, need: 'read' | 'write'): Promise<EnvelopeRow> {
  const env = await loadEnvelopeFor(c, c.req.param('id')!, need)
  return expireIfDue(c.get('deps'), env)
}

async function envelopeJson(c: Context<AppEnv>, envelopeId: string, status: 200 | 201 = 200) {
  const deps = c.get('deps')
  const agg = await loadAggregate(deps.db, envelopeId)
  return c.json<Envelope>(await toEnvelope(deps, agg, c.get('auth')?.email ?? null), status)
}

export function envelopesRoutes() {
  const r = createRouter()

  r.get('/', async (c) => {
    const auth = requireAuth(c)
    const query = parseQuery(c, listEnvelopesQuerySchema)
    return c.json<Paginated<EnvelopeSummary>>(await listEnvelopes(c.get('deps'), auth, query))
  })

  r.post('/', async (c) => {
    const auth = requireAuth(c)
    if (auth.role === 'viewer') throw new AppError('forbidden', 'Viewers cannot create envelopes.')
    const input = await parseJson(c, createEnvelopeRequestSchema)
    const id = await createEnvelope(c.get('deps'), auth, requestMeta(c), input)
    return envelopeJson(c, id, 201)
  })

  r.get('/:id', async (c) => {
    const env = await envelopeFor(c, 'read')
    return envelopeJson(c, env.id)
  })

  r.patch('/:id', async (c) => {
    const env = await envelopeFor(c, 'write')
    const input = await parseJson(c, updateEnvelopeRequestSchema)
    await updateEnvelope(c.get('deps'), env, input)
    return envelopeJson(c, env.id)
  })

  r.delete('/:id', async (c) => {
    const env = await envelopeFor(c, 'write')
    await deleteEnvelope(c.get('deps'), env)
    return c.body(null, 204)
  })

  // ---- documents ----
  r.post('/:id/documents', async (c) => {
    const env = await envelopeFor(c, 'write')
    if (env.status !== 'draft') throw invalidState('Only draft envelopes can be changed.')
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      throw new AppError('unsupported_media_type', 'Upload the PDF as multipart/form-data in a field named "file".')
    }
    const body = await c.req.parseBody()
    const file = body.file
    if (!(file instanceof File)) {
      throw new AppError('validation_failed', 'Attach one PDF in a field named "file".', [{ path: 'file', message: 'Required.' }])
    }
    const doc = await addDocument(c.get('deps'), env, file)
    return c.json<DocumentInfo>(toDocumentInfo(doc), 201)
  })

  r.patch('/:id/documents/:docId', async (c) => {
    const env = await envelopeFor(c, 'write')
    const input = await parseJson(c, updateDocumentRequestSchema)
    await updateDocument(c.get('deps'), env, c.req.param('docId'), input)
    return envelopeJson(c, env.id)
  })

  r.delete('/:id/documents/:docId', async (c) => {
    const env = await envelopeFor(c, 'write')
    await deleteDocument(c.get('deps'), env, c.req.param('docId'))
    return envelopeJson(c, env.id)
  })

  r.get('/:id/documents/:docId/file', async (c) => {
    const env = await envelopeFor(c, 'read')
    const deps = c.get('deps')
    const doc = await findDocument(deps, env.id, c.req.param('docId'))
    const auth = requireAuth(c)
    const { bytes } = await readVerifiedForServing(deps, doc.fileId, { expectSha256: doc.sha256 }, {
      workspaceId: env.workspaceId, envelopeId: env.id, file: 'original', documentId: doc.id, filename: doc.filename,
      channel: 'sender_download', actor: userActor(auth), meta: requestMeta(c),
    })
    if (env.status !== 'draft') {
      await runInTx(deps.db, (tx) =>
        recordEvent(deps, tx, {
          envelopeId: env.id,
          type: 'document.downloaded',
          actor: userActor(auth),
          meta: requestMeta(c),
          data: { file: 'original', documentId: doc.id, filename: doc.filename },
        }),
      )
    }
    return pdfResponse(bytes, doc.filename)
  })

  registerDocumentPreviewRoute(r) // GET /:id/documents/:docId/preview: unaudited, for on-screen pages (#106)

  // ---- recipients and fields ----
  r.put('/:id/recipients', async (c) => {
    const env = await envelopeFor(c, 'write')
    const input = await parseJson(c, putRecipientsRequestSchema)
    await putRecipients(c.get('deps'), env, input)
    return envelopeJson(c, env.id)
  })

  r.put('/:id/fields', async (c) => {
    const env = await envelopeFor(c, 'write')
    const input = await parseJson(c, putFieldsRequestSchema)
    await putFields(c.get('deps'), env, input)
    return envelopeJson(c, env.id)
  })

  // Security #96: besides the per-recipient hour (recipients.ts), every sender has an hourly budget of
  // invitation mail triggered by hand (corrections and reminders together).
  const deliveryBudget = rateLimit({ name: 'envelope-delivery', limit: 60, windowMs: 60 * 60 * 1000, key: (c) => requireAuth(c).userId })

  r.patch('/:id/recipients/:rid', deliveryBudget, async (c) => {
    const env = await envelopeFor(c, 'write')
    const input = await parseJson(c, correctRecipientRequestSchema)
    await correctRecipient(c.get('deps'), requireAuth(c), requestMeta(c), env, c.req.param('rid'), input)
    return envelopeJson(c, env.id)
  })

  r.post('/:id/recipients/:rid/remind', deliveryBudget, async (c) => {
    const env = await envelopeFor(c, 'write')
    const updated = await remindRecipient(c.get('deps'), requireAuth(c), requestMeta(c), env, c.req.param('rid'))
    return c.json<Recipient>(toRecipient(updated))
  })

  // ---- lifecycle ----
  r.post('/:id/send', async (c) => {
    const env = await envelopeFor(c, 'write')
    const input = await parseJson(c, sendEnvelopeRequestSchema)
    await sendEnvelope(c.get('deps'), requireAuth(c), requestMeta(c), env, input)
    return envelopeJson(c, env.id)
  })

  r.post('/:id/void', async (c) => {
    const env = await envelopeFor(c, 'write')
    const { reason } = await parseJson(c, voidEnvelopeRequestSchema)
    await voidEnvelope(c.get('deps'), requireAuth(c), requestMeta(c), env, reason)
    await recordOrgEventFor(c, { type: 'envelope.voided', workspaceId: env.workspaceId, target: { type: 'envelope', id: env.id, label: env.title }, data: { reason } })
    return envelopeJson(c, env.id)
  })

  r.post('/:id/sign-link', async (c) => {
    const env = await envelopeFor(c, 'read')
    const deps = c.get('deps')
    const token = await issueSenderSignLink(deps, requireAuth(c), env)
    return c.json<SignLinkResponse>({ url: signLink(deps.config.appUrl, token) })
  })

  // ---- completed outputs ----
  const completedFile = (which: 'completed' | 'certificate') => async (c: Context<AppEnv>) => {
    const env = await envelopeFor(c, 'read')
    const deps = c.get('deps')
    const fresh = await getEnvelopeRow(deps.db, env.id)
    const fileId = which === 'completed' ? fresh.completedFileId : fresh.certificateFileId
    if (fresh.status !== 'completed' || !fileId) throw invalidState('This envelope is not completed yet.')
    const auth = requireAuth(c)
    const filename = derivedFilename(fresh.title, which === 'completed' ? ' (signed)' : ' (certificate)')
    const { bytes } = await readVerifiedForServing(
      deps,
      fileId,
      { expectSha256: which === 'completed' ? fresh.completedSha256 : fresh.certificateSha256 },
      { workspaceId: fresh.workspaceId, envelopeId: env.id, file: which, filename, channel: 'sender_download', actor: userActor(auth), meta: requestMeta(c) },
    )
    await runInTx(deps.db, (tx) =>
      recordEvent(deps, tx, { envelopeId: env.id, type: 'document.downloaded', actor: userActor(auth), meta: requestMeta(c), data: { file: which, filename } }),
    )
    return pdfResponse(bytes, filename)
  }
  r.get('/:id/completed', completedFile('completed'))
  r.get('/:id/certificate', completedFile('certificate'))

  return r
}
