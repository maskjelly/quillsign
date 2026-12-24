import { newId, type PageInfo } from '@quillsign/core'
import { and, asc, count, eq, sql } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError, notFound } from '../../platform/errors'
import { storageKeys } from '../../platform/storage/index'
import { runInTx } from '../audit/service'
import { assertNotOnLegalHold } from '../retention/service'
import { files } from '../files/schema'
import { deleteFiles, storeFile } from '../files/service'
import type { DocumentRow, EnvelopeRow } from './load'
import { loadDocuments } from './load'
import { inspectPdfBounded } from './pdf-inspect-pool'
import { claimDraft } from './draft-guard'
import { assertDraft } from './service'
import { documents, fields } from './schema'

// Documents of a draft envelope (docs/ARCHITECTURE.md §6, §10.4): upload one PDF per request (validated,
// hashed, page geometry read with pdf-lib), rename / reorder, delete. Immutable once the envelope is sent.

/** Hard caps independent of plan: keep an envelope reasonable to stamp in memory (per-document caps: pdf-inspect.ts). */
const MAX_DOCUMENTS_PER_ENVELOPE = 20
const MAX_TOTAL_PAGES_PER_ENVELOPE = 5000
/** Aggregate size of an envelope's documents, as a multiple of the per-upload limit (MAX_UPLOAD_MB). */
const MAX_TOTAL_BYTES_FACTOR = 4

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

/** Validate and inspect PDF bytes: 415 not a PDF, 422 pdf_encrypted / pdf_invalid (bounded worker, #85). */
export async function inspectPdf(bytes: Uint8Array): Promise<PageInfo[]> {
  if (!looksLikePdf(bytes)) throw new AppError('unsupported_media_type', 'Only PDF files can be uploaded.')
  return inspectPdfBounded(bytes)
}

export async function addDocument(deps: Deps, env: EnvelopeRow, file: File): Promise<DocumentRow> {
  assertDraft(env)
  if (file.size > deps.config.maxUploadBytes) {
    throw new AppError('payload_too_large', `Files can be at most ${Math.round(deps.config.maxUploadBytes / 1024 / 1024)} MB.`)
  }
  if (file.size === 0) throw new AppError('pdf_invalid', 'The file is empty.')
  // Fast path only (before spending a parse on it): the authoritative check repeats inside the insert
  // transaction (code-review #74, security #85).
  assertRoomForDocument(deps, await envelopeUsage(deps.db, env.id), { pages: 0, bytes: file.size })
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pages = await inspectPdf(bytes)

  const id = newId('doc')
  const stored = await storeFile(deps, deps.db, {
    workspaceId: env.workspaceId,
    storageKey: storageKeys.document(env.id, id),
    bytes,
    contentType: 'application/pdf',
  })
  try {
    return await runInTx(deps.db, async (tx) => {
      await claimDraft(deps, tx, env.id)
      const usage = await envelopeUsage(tx, env.id)
      assertRoomForDocument(deps, usage, { pages: pages.length, bytes: stored.sizeBytes })
      const row = {
        id,
        envelopeId: env.id,
        position: usage.documents,
        filename: sanitizeFilename(file.name),
        fileId: stored.id,
        sha256: stored.sha256,
        pageCount: pages.length,
        pages,
        createdAt: deps.clock(),
      }
      await tx.insert(documents).values(row)
      return { ...row, sizeBytes: stored.sizeBytes }
    })
  } catch (err) {
    // Rejected (no longer a draft, or the room went to a parallel upload): drop the staged blob.
    await deleteFiles(deps, deps.db, [stored.id])
    throw err
  }
}

interface EnvelopeUsage { documents: number; pages: number; bytes: number }

async function envelopeUsage(db: Db | Tx, envelopeId: string): Promise<EnvelopeUsage> {
  const [row] = await db
    .select({ documents: count(), pages: sql<number>`coalesce(sum(${documents.pageCount}), 0)`, bytes: sql<number>`coalesce(sum(${files.sizeBytes}), 0)` })
    .from(documents)
    .innerJoin(files, eq(files.id, documents.fileId))
    .where(eq(documents.envelopeId, envelopeId))
  return { documents: row?.documents ?? 0, pages: Number(row?.pages ?? 0), bytes: Number(row?.bytes ?? 0) }
}

function assertRoomForDocument(deps: Pick<Deps, 'config'>, usage: EnvelopeUsage, incoming: { pages: number; bytes: number }): void {
  const tooMany = (message: string, detail: string) => new AppError('validation_failed', message, [{ path: 'file', message: detail }])
  if (usage.documents >= MAX_DOCUMENTS_PER_ENVELOPE) {
    throw tooMany(`An envelope can hold at most ${MAX_DOCUMENTS_PER_ENVELOPE} documents.`, 'Too many documents.')
  }
  if (usage.pages + incoming.pages > MAX_TOTAL_PAGES_PER_ENVELOPE) {
    throw tooMany(`An envelope can hold at most ${MAX_TOTAL_PAGES_PER_ENVELOPE} pages in total.`, 'Too many pages.')
  }
  const maxBytes = deps.config.maxUploadBytes * MAX_TOTAL_BYTES_FACTOR
  if (usage.bytes + incoming.bytes > maxBytes) {
    throw tooMany(`An envelope's documents can be at most ${Math.round(maxBytes / 1024 / 1024)} MB in total.`, 'Too large in total.')
  }
}

async function getDocument(db: Db | Tx, envelopeId: string, docId: string) {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, docId), eq(documents.envelopeId, envelopeId)))
    .limit(1)
  if (!doc) throw notFound('Document not found.')
  return doc
}

export async function updateDocument(deps: Deps, env: EnvelopeRow, docId: string, input: { filename?: string; position?: number }) {
  assertDraft(env)
  await runInTx(deps.db, async (tx) => {
    await claimDraft(deps, tx, env.id)
    await getDocument(tx, env.id, docId)
    if (input.filename !== undefined) {
      await tx.update(documents).set({ filename: sanitizeFilename(input.filename) }).where(eq(documents.id, docId))
    }
    if (input.position !== undefined) {
      const ordered = await tx.select({ id: documents.id }).from(documents).where(eq(documents.envelopeId, env.id)).orderBy(asc(documents.position))
      const ids = ordered.map((d) => d.id).filter((id) => id !== docId)
      ids.splice(Math.min(input.position, ids.length), 0, docId)
      for (const [i, id] of ids.entries()) await tx.update(documents).set({ position: i }).where(eq(documents.id, id))
    }
  })
}

export async function deleteDocument(deps: Deps, env: EnvelopeRow, docId: string) {
  assertDraft(env)
  // The blob is removed only after the row deletion committed; a send that won the race keeps both.
  const doc = await runInTx(deps.db, async (tx) => {
    await claimDraft(deps, tx, env.id)
    // 409 legal_hold (task #190): a held draft keeps its documents, with or without ee loaded.
    await assertNotOnLegalHold(deps, env.id, tx, 'This envelope is under legal hold, so its documents cannot be removed. An admin must release the hold first.')
    const found = await getDocument(tx, env.id, docId)
    await tx.delete(fields).where(eq(fields.documentId, docId))
    await tx.delete(documents).where(eq(documents.id, docId))
    const rest = await tx.select({ id: documents.id }).from(documents).where(eq(documents.envelopeId, env.id)).orderBy(asc(documents.position))
    for (const [i, d] of rest.entries()) await tx.update(documents).set({ position: i }).where(eq(documents.id, d.id))
    return found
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
