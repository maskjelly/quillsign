import { newId } from '@quillsign/core'
import { and, asc, count, eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { AppError, notFound } from '../../platform/errors'
import { storageKeys } from '../../platform/storage/index'
import { runInTx } from '../audit/service'
import { inspectPdf, sanitizeFilename } from '../envelopes/documents'
import { deleteFiles, storeFile } from '../files/service'
import { loadTemplateDocuments, type TemplateDocumentRow, type TemplateRow } from './load'
import { touchTemplate } from './service'
import { templateDocuments, templateFields } from './schema'

// Template documents: same validation as envelope uploads (inspectPdf: 415 not a PDF, 422 pdf_invalid /
// pdf_encrypted, page geometry read with pdf-lib), stored under templates/<templateId>/<docId>.pdf.

const MAX_DOCUMENTS_PER_TEMPLATE = 20

export async function addTemplateDocument(deps: Deps, tpl: TemplateRow, file: File): Promise<TemplateDocumentRow> {
  if (file.size > deps.config.maxUploadBytes) {
    throw new AppError('payload_too_large', `Files can be at most ${Math.round(deps.config.maxUploadBytes / 1024 / 1024)} MB.`)
  }
  if (file.size === 0) throw new AppError('pdf_invalid', 'The file is empty.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pages = await inspectPdf(bytes)

  const [{ n } = { n: 0 }] = await deps.db.select({ n: count() }).from(templateDocuments).where(eq(templateDocuments.templateId, tpl.id))
  if (n >= MAX_DOCUMENTS_PER_TEMPLATE) {
    throw new AppError('validation_failed', `A template can hold at most ${MAX_DOCUMENTS_PER_TEMPLATE} documents.`, [{ path: 'file', message: 'Too many documents.' }])
  }

  const id = newId('tdc')
  const stored = await storeFile(deps, deps.db, {
    workspaceId: tpl.workspaceId,
    storageKey: storageKeys.templateDocument(tpl.id, id),
    bytes,
    contentType: 'application/pdf',
  })
  try {
    return await runInTx(deps.db, async (tx) => {
      const [{ n: position } = { n: 0 }] = await tx.select({ n: count() }).from(templateDocuments).where(eq(templateDocuments.templateId, tpl.id))
      const row = {
        id,
        templateId: tpl.id,
        position,
        filename: sanitizeFilename(file.name),
        fileId: stored.id,
        sha256: stored.sha256,
        pageCount: pages.length,
        pages,
        createdAt: deps.clock(),
      }
      await tx.insert(templateDocuments).values(row)
      await touchTemplate(deps, tx, tpl.id)
      return { ...row, sizeBytes: stored.sizeBytes }
    })
  } catch (err) {
    await deleteFiles(deps, deps.db, [stored.id])
    throw err
  }
}

export async function findTemplateDocument(deps: Deps, templateId: string, docId: string): Promise<TemplateDocumentRow> {
  const doc = (await loadTemplateDocuments(deps.db, templateId)).find((d) => d.id === docId)
  if (!doc) throw notFound('Document not found.')
  return doc
}

export async function updateTemplateDocument(deps: Deps, tpl: TemplateRow, docId: string, input: { filename?: string; position?: number }) {
  await findTemplateDocument(deps, tpl.id, docId)
  await runInTx(deps.db, async (tx) => {
    if (input.filename !== undefined) {
      await tx.update(templateDocuments).set({ filename: sanitizeFilename(input.filename) }).where(eq(templateDocuments.id, docId))
    }
    if (input.position !== undefined) {
      const ordered = await tx
        .select({ id: templateDocuments.id })
        .from(templateDocuments)
        .where(eq(templateDocuments.templateId, tpl.id))
        .orderBy(asc(templateDocuments.position))
      const ids = ordered.map((d) => d.id).filter((id) => id !== docId)
      ids.splice(Math.min(input.position, ids.length), 0, docId)
      for (const [i, id] of ids.entries()) await tx.update(templateDocuments).set({ position: i }).where(eq(templateDocuments.id, id))
    }
    await touchTemplate(deps, tx, tpl.id)
  })
}

export async function deleteTemplateDocument(deps: Deps, tpl: TemplateRow, docId: string) {
  const doc = await findTemplateDocument(deps, tpl.id, docId)
  await runInTx(deps.db, async (tx) => {
    await tx.delete(templateFields).where(and(eq(templateFields.templateId, tpl.id), eq(templateFields.documentId, docId)))
    await tx.delete(templateDocuments).where(eq(templateDocuments.id, docId))
    const rest = await tx
      .select({ id: templateDocuments.id })
      .from(templateDocuments)
      .where(eq(templateDocuments.templateId, tpl.id))
      .orderBy(asc(templateDocuments.position))
    for (const [i, d] of rest.entries()) await tx.update(templateDocuments).set({ position: i }).where(eq(templateDocuments.id, d.id))
    await touchTemplate(deps, tx, tpl.id)
  })
  await deleteFiles(deps, deps.db, [doc.fileId])
}
