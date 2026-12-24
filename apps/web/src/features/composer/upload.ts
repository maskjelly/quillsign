import type { DocumentInfo } from '@quillsign/core'
import { rebuildFromImages } from '@quillsign/core/pdf/rebuild'
import { dataUrlToBytes } from '../../lib/image'
import { isApiClientError, uploadDocument } from '../../lib/api'
import { openPdf } from '../../lib/pdf'

// PDF upload for the builder (DESIGN §5.6 step 1, ARCHITECTURE §6: the server rejects encrypted PDFs
// with 422 pdf_encrypted; the web offers a client-side rebuild from page images, the MVP fallback).

export const MAX_UPLOAD_MB = 25

export type UploadErrorKind = 'not_pdf' | 'too_large' | 'encrypted' | 'invalid' | 'other'

export class UploadError extends Error {
  readonly kind: UploadErrorKind
  constructor(kind: UploadErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

export const UPLOAD_COPY: Record<Exclude<UploadErrorKind, 'other'>, string> = {
  not_pdf: 'That isn’t a PDF. If it’s a Word or Pages file, export it as PDF first.',
  too_large: `That file is too big. Max ${MAX_UPLOAD_MB} MB.`,
  encrypted: 'This PDF is locked against editing. We can rebuild a copy from its page images: it looks the same, but its text won’t be selectable.',
  invalid: 'Couldn’t open that PDF. It may be damaged.',
}

export function checkFile(file: File): UploadError | null {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) return new UploadError('not_pdf', UPLOAD_COPY.not_pdf)
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return new UploadError('too_large', UPLOAD_COPY.too_large)
  return null
}

/** Map an upload failure from any PDF endpoint (envelope or template) to a friendly UploadError. */
export function toUploadError(err: unknown): UploadError {
  if (err instanceof UploadError) return err
  if (isApiClientError(err)) {
    if (err.code === 'pdf_encrypted') return new UploadError('encrypted', UPLOAD_COPY.encrypted)
    if (err.code === 'pdf_invalid') return new UploadError('invalid', UPLOAD_COPY.invalid)
    if (err.code === 'unsupported_media_type') return new UploadError('not_pdf', UPLOAD_COPY.not_pdf)
    if (err.code === 'payload_too_large') return new UploadError('too_large', UPLOAD_COPY.too_large)
    return new UploadError('other', err.message)
  }
  return new UploadError('other', 'Couldn’t upload that file. Check your connection and try again.')
}

/** Upload one PDF to a draft envelope; maps API errors to friendly kinds. */
export async function uploadPdf(envelopeId: string, bytes: Uint8Array, filename: string): Promise<DocumentInfo> {
  try {
    return await uploadDocument(envelopeId, new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename)
  } catch (err) {
    throw toUploadError(err)
  }
}

/** Rebuild a locked PDF from rendered page images, in the browser (same as Quick Sign's fallback). */
export async function rebuildLockedPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const pdf = await openPdf(bytes)
  const pages = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const vp1 = page.getViewport({ scale: 1 })
    const vp = page.getViewport({ scale: 2.5 })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(vp.width)
    canvas.height = Math.ceil(vp.height)
    await page.render({ canvas, viewport: vp, background: '#ffffff' }).promise
    pages.push({ jpg: dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.92)), width: vp1.width, height: vp1.height })
  }
  return rebuildFromImages(pages)
}

/** "Lease renewal 2027.pdf" -> "Lease renewal 2027". */
export const titleFromFilename = (name: string) => name.replace(/\.pdf$/i, '').trim() || 'Untitled envelope'

/** Long file names keep their ending: "Master services agreement … (final) v3.pdf". */
export const middleTruncate = (name: string, max = 64) => (name.length <= max ? name : `${name.slice(0, max - 22)}…${name.slice(-21)}`)
