import type { DocumentInfo, Envelope, Template, TemplateSummary } from '@quillsign/core'
import {
  createEnvelopeFromTemplateRequestSchema, createTemplateRequestSchema, putTemplateFieldsRequestSchema,
  putTemplateRolesRequestSchema, updateDocumentRequestSchema, updateTemplateRequestSchema,
} from '@quillsign/core/api/schemas'
import type { Context } from 'hono'
import type { AppEnv } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { loadEnvelopeFor, requireAuth } from '../auth/middleware'
import { requestMeta, userActor } from '../audit/service'
import { setTemplateCounter } from '../entitlements/index'
import { pdfResponse } from '../envelopes/documents'
import { loadAggregate } from '../envelopes/load'
import { toEnvelope } from '../envelopes/serialize'
import { readVerifiedForServing } from '../files/integrity'
import { addTemplateDocument, deleteTemplateDocument, findTemplateDocument, updateTemplateDocument } from './documents'
import { createEnvelopeFromTemplate } from './instantiate'
import { countTemplates, listTemplateRows, loadTemplateAggregate, loadTemplateFor } from './load'
import { putTemplateFields, putTemplateRoles } from './roles'
import { toTemplate, toTemplateDocument, toTemplateSummary } from './serialize'
import { createTemplate, deleteTemplate, updateTemplate } from './service'

// /api/templates (docs/ARCHITECTURE.md §10.10). Owner: backend-templates (task #23).
// Personal templates: list/create in the active workspace, by id only the creator (any workspace they belong to).

async function templateJson(c: Context<AppEnv>, templateId: string, status: 200 | 201 = 200) {
  return c.json<Template>(toTemplate(await loadTemplateAggregate(c.get('deps').db, templateId)), status)
}

export function templatesRoutes() {
  // The entitlements module counts templates through this hook for the plan's `templates` limit and usage.
  setTemplateCounter(countTemplates)
  const r = createRouter()

  r.get('/', async (c) => {
    const auth = requireAuth(c)
    const rows = await listTemplateRows(c.get('deps').db, auth.workspaceId, auth.userId)
    return c.json<{ items: TemplateSummary[] }>({ items: rows.map(toTemplateSummary) })
  })

  r.post('/', async (c) => {
    const auth = requireAuth(c)
    const input = await parseJson(c, createTemplateRequestSchema)
    const source = input.fromEnvelopeId ? await loadEnvelopeFor(c, input.fromEnvelopeId, 'read') : undefined
    const id = await createTemplate(c.get('deps'), auth, input, source)
    return templateJson(c, id, 201)
  })

  r.get('/:id', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'read')
    return templateJson(c, tpl.id)
  })

  r.patch('/:id', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    const input = await parseJson(c, updateTemplateRequestSchema)
    await updateTemplate(c.get('deps'), tpl, input)
    return templateJson(c, tpl.id)
  })

  r.delete('/:id', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    await deleteTemplate(c.get('deps'), tpl)
    return c.body(null, 204)
  })

  // ---- documents ----
  r.post('/:id/documents', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    if (!(c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      throw new AppError('unsupported_media_type', 'Upload the PDF as multipart/form-data in a field named "file".')
    }
    const file = (await c.req.parseBody()).file
    if (!(file instanceof File)) {
      throw new AppError('validation_failed', 'Attach one PDF in a field named "file".', [{ path: 'file', message: 'Required.' }])
    }
    const doc = await addTemplateDocument(c.get('deps'), tpl, file)
    return c.json<DocumentInfo>(toTemplateDocument(doc), 201)
  })

  r.patch('/:id/documents/:docId', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    const input = await parseJson(c, updateDocumentRequestSchema)
    await updateTemplateDocument(c.get('deps'), tpl, c.req.param('docId'), input)
    return templateJson(c, tpl.id)
  })

  r.delete('/:id/documents/:docId', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    await deleteTemplateDocument(c.get('deps'), tpl, c.req.param('docId'))
    return templateJson(c, tpl.id)
  })

  r.get('/:id/documents/:docId/file', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'read')
    const deps = c.get('deps')
    const doc = await findTemplateDocument(deps, tpl.id, c.req.param('docId'))
    const { bytes } = await readVerifiedForServing(deps, doc.fileId, { expectSha256: doc.sha256 }, {
      workspaceId: tpl.workspaceId, envelopeId: null, file: 'template', documentId: doc.id, filename: doc.filename,
      channel: 'template_download', actor: userActor(requireAuth(c)), meta: requestMeta(c),
    })
    return pdfResponse(bytes, doc.filename)
  })

  // ---- roles and fields ----
  r.put('/:id/roles', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    await putTemplateRoles(c.get('deps'), tpl, await parseJson(c, putTemplateRolesRequestSchema))
    return templateJson(c, tpl.id)
  })

  r.put('/:id/fields', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    await putTemplateFields(c.get('deps'), tpl, await parseJson(c, putTemplateFieldsRequestSchema))
    return templateJson(c, tpl.id)
  })

  // ---- use ----
  r.post('/:id/envelopes', async (c) => {
    const tpl = await loadTemplateFor(c, c.req.param('id'), 'write')
    const input = await parseJson(c, createEnvelopeFromTemplateRequestSchema)
    const deps = c.get('deps')
    const envelopeId = await createEnvelopeFromTemplate(deps, requireAuth(c), requestMeta(c), tpl, input)
    const agg = await loadAggregate(deps.db, envelopeId)
    return c.json<Envelope>(await toEnvelope(deps, agg, c.get('auth')?.email ?? null), 201)
  })

  return r
}
