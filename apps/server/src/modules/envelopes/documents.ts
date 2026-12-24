import { loadPdfForEditing, newId, pageGeometry, PdfEncryptedError, type PageInfo } from '@quillsign/core'
import { and, asc, count, eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { AppError, notFound } from '../../platform/errors'
import { storageKeys } from '../../platform/storage/index'
import { runInTx } from '../audit/service'
import { deleteFiles, storeFile } from '../files/service'
import type { DocumentRow, EnvelopeRow } from './load'
import { loadDocuments } from './load'
import { assertDraft, touch } from './service'
import { documents, envelopes, fields } from './schema'

// Documents of a draft envelope (docs/ARCHITECTURE.md §6, §10.4): upload one PDF per request (validated,
// hashed, page geometry read with pdf-lib), rename / reorder, delete. Immutable once the envelope is sent.

/** Hard caps independent of plan: keep a single upload and an envelope reasonable to stamp in memory. */
const MAX_PAGES_PER_DOCUMENT = 2000
const MAX_DOCUMENTS_PER_ENVELOPE = 20

/** Display-only filename: strip any path, control and reserved characters; keep it short; end in .pdf. */
export function sanitizeFilename(raw: string | null | undefined): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? ''
  let name = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
  if (!name) name = 'document.pdf'
  if (!/\.pdf$/i.test(name)) name = `${name}.pdf`
  if (name.length > 200) name = `${name.slice(0, 196).trimEnd()}.pdf`
  return name
}

function looksLikePdf(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  return head.includes('%PDF-')
}

/** Validate and inspect PDF bytes: 415 not a PDF, 422 pdf_encrypted / pdf_invalid. */
export async function inspectPdf(bytes: Uint8Array): Promise<PageInfo[]> {
  if (!looksLikePdf(bytes)) throw new AppError('unsupported_media_type', 'Only PDF files can be uploaded.')
  let pages: PageInfo[]
  try {
    const doc = await loadPdfForEditing(bytes)
    pages = doc.getPages().map((p) => {
      const g = pageGeometry(p)
      return { width: g.width, height: g.height, rotation: g.rotation }
    })
  } catch (err) {
    if (err instanceof PdfEncryptedError) {
      throw new AppError('pdf_encrypted', 'This PDF is password-protected or encrypted. Make an editable copy and upload that instead.')
    }
    // PdfInvalidError, or pdf-lib tripping over a structurally broken file (e.g. no catalog / page tree).
    throw new AppError('pdf_invalid', 'This file could not be read as a PDF.')
  }
  if (pages.length === 0) throw new AppError('pdf_invalid', 'This PDF has no pages.')
  if (pages.length > MAX_PAGES_PER_DOCUMENT) {
    throw new AppError('pdf_invalid', `This PDF has ${pages.length} pages; the maximum is ${MAX_PAGES_PER_DOCUMENT}.`)
  }
  if (pages.some((p) => !(p.width > 0 && p.height > 0))) throw new AppError('pdf_invalid', 'This PDF has a page with no size.')
  return pages
}

export async function addDocument(deps: Deps, env: EnvelopeRow, file: File): Promise<DocumentRow> {
  assertDraft(env)
  if (file.size > deps.config.maxUploadBytes) {
    throw new AppError('payload_too_large', `Files can be at most ${Math.round(deps.config.maxUploadBytes / 1024 / 1024)} MB.`)
  }
  if (file.size === 0) throw new AppError('pdf_invalid', 'The file is empty.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pages = await inspectPdf(bytes)

  const [{ n } = { n: 0 }] = await deps.db.select({ n: count() }).from(documents).where(eq(documents.envelopeId, env.id))
  if (n >= MAX_DOCUMENTS_PER_ENVELOPE) throw new AppError('validation_failed', `An envelope can hold at most ${MAX_DOCUMENTS_PER_ENVELOPE} documents.`, [{ path: 'file', message: 'Too many documents.' }])

  const id = newId('doc')
  const stored = await storeFile(deps, deps.db, {
    workspaceId: env.workspaceId,
    storageKey: storageKeys.document(env.id, id),
    bytes,
    contentType: 'application/pdf',
  })
  try {
    return await runInTx(deps.db, async (tx) => {
      const [current] = await tx.select({ status: envelopes.status }).from(envelopes).where(eq(envelopes.id, env.id)).limit(1)
      if (current?.status !== 'draft') throw new AppError('invalid_state', 'Only draft envelopes can be changed.')
      const [{ n: position } = { n: 0 }] = await tx.select({ n: count() }).from(documents).where(eq(documents.envelopeId, env.id))
      const row = {
        id,
        envelopeId: env.id,
        position,
        filename: sanitizeFilename(file.name),
        fileId: stored.id,
        sha256: stored.sha256,
        pageCount: pages.length,
        pages,
        createdAt: deps.clock(),
      }
      await tx.insert(documents).values(row)
      await touch(deps, tx, env.id)
      return { ...row, sizeBytes: stored.sizeBytes }
    })
  } catch (err) {
    await deleteFiles(deps, deps.db, [stored.id])
    throw err
  }
}

async function getDocument(deps: Deps, envelopeId: string, docId: string) {
  const [doc] = await deps.db
    .select()
    .from(documents)
    .where(and(eq(documents.id, docId), eq(documents.envelopeId, envelopeId)))
    .limit(1)
  if (!doc) throw notFound('Document not found.')
  return doc
}

export async function updateDocument(deps: Deps, env: EnvelopeRow, docId: string, input: { filename?: string; position?: number }) {
  assertDraft(env)
  await getDocument(deps, env.id, docId)
  await runInTx(deps.db, async (tx) => {
    if (input.filename !== undefined) {
      await tx.update(documents).set({ filename: sanitizeFilename(input.filename) }).where(eq(documents.id, docId))
    }
    if (input.position !== undefined) {
      const ordered = await tx.select({ id: documents.id }).from(documents).where(eq(documents.envelopeId, env.id)).orderBy(asc(documents.position))
      const ids = ordered.map((d) => d.id).filter((id) => id !== docId)
      ids.splice(Math.min(input.position, ids.length), 0, docId)
      for (const [i, id] of ids.entries()) await tx.update(documents).set({ position: i }).where(eq(documents.id, id))
    }
    await touch(deps, tx, env.id)
  })
}

export async function deleteDocument(deps: Deps, env: EnvelopeRow, docId: string) {
  assertDraft(env)
  const doc = await getDocument(deps, env.id, docId)
  await runInTx(deps.db, async (tx) => {
    await tx.delete(fields).where(eq(fields.documentId, docId))
    await tx.delete(documents).where(eq(documents.id, docId))
    const rest = await tx.select({ id: documents.id }).from(documents).where(eq(documents.envelopeId, env.id)).orderBy(asc(documents.position))
    for (const [i, d] of rest.entries()) await tx.update(documents).set({ position: i }).where(eq(documents.id, d.id))
    await touch(deps, tx, env.id)
  })
  await deleteFiles(deps, deps.db, [doc.fileId])
}

export async function findDocument(deps: Deps, envelopeId: string, docId: string): Promise<DocumentRow> {
  const doc = (await loadDocuments(deps.db, envelopeId)).find((d) => d.id === docId)
  if (!doc) throw notFound('Document not found.')
  return doc
}

/** RFC 6266/5987 Content-Disposition for a download (ASCII fallback + UTF-8 filename*). */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

export function pdfResponse(bytes: Uint8Array, filename: string): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': contentDisposition(filename),
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'private, no-store',
    },
  })
}

/** "Lease agreement.pdf" -> "Lease agreement (signed).pdf" style names for generated files. */
export function derivedFilename(title: string, suffix: string): string {
  const base = sanitizeFilename(title).replace(/\.pdf$/i, '')
  return `${base}${suffix}.pdf`
}
