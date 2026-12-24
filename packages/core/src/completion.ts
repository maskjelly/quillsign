import { PDFDocument } from 'pdf-lib'
import type { CertificateInput } from './api/certificate'
import type { Field } from './api/envelopes'
import { buildCertificate, type CertificateOptions } from './certificate/build'
import { PdfEncryptedError, PdfFlattenError, PdfInvalidError } from './pdf/errors'
import { loadFlattened } from './pdf/flatten'
import type { FontSet } from './pdf/fonts'
import { applyProvenance } from './pdf/provenance'
import { stampDocument, type StampItem } from './pdf/stamp'
import { LINE_FACTOR, MIN_FIT_FONT_SIZE } from './pdf/text'

// Completion pipeline pieces (docs/ARCHITECTURE.md §6.2, §6.5). The server loads data, calls these, then
// hashes and stores the results. Everything here is pure (bytes in, bytes out).

export { buildCertificate, certificatePageSizeFor, type CertificateOptions, type CertificateResult } from './certificate/build'
export { hashLines, isoUtc, localTime, summarizeUserAgent } from './certificate/format'

/** The Field properties stamping needs (Field from the API satisfies it). */
export type StampableField = Pick<Field, 'kind' | 'page' | 'x' | 'y' | 'w' | 'h' | 'value' | 'signatureId' | 'fontSize'>

/** Default text size when a field has none: what fits its height (MVP: height = size × LINE_FACTOR), max 12. */
export function defaultFontSize(h: number): number {
  return Math.min(12, Math.max(MIN_FIT_FONT_SIZE, h / LINE_FACTOR))
}

/**
 * Map one document's filled fields to stamp items (§6.2): signature/initials -> the adopted PNG (aspect
 * kept, centred, like the signer preview); name/email/date_signed/text -> text; checkbox 'true' -> check.
 * Fields without a value (optional, unfilled) are skipped. Pass only the fields of the document you stamp.
 */
export function fieldsToStampItems(
  fields: readonly StampableField[],
  marks: ReadonlyMap<string, Uint8Array> | Readonly<Record<string, Uint8Array>>,
): StampItem[] {
  const markFor = (id: string) => (marks instanceof Map ? marks.get(id) : (marks as Record<string, Uint8Array>)[id])
  const items: StampItem[] = []
  for (const f of fields) {
    const box = { page: f.page, x: f.x, y: f.y, w: f.w, h: f.h }
    switch (f.kind) {
      case 'signature':
      case 'initials': {
        const png = f.signatureId ? markFor(f.signatureId) : undefined
        if (png) items.push({ kind: 'image', ...box, png, fit: 'contain' })
        break
      }
      case 'checkbox':
        if (f.value === 'true') items.push({ kind: 'check', ...box })
        break
      case 'name':
      case 'email':
      case 'date_signed':
      case 'text':
        if (f.value && f.value.trim()) items.push({ kind: 'text', ...box, text: f.value, fontSize: f.fontSize ?? defaultFontSize(f.h) })
        break
    }
  }
  return items
}

export interface CompletionDocument {
  /** Original PDF bytes (as frozen at send). */
  bytes: Uint8Array
  /** Stamp items for this document (fieldsToStampItems). */
  items: StampItem[]
}

export interface AssembleInput {
  envelopeId: string
  title: string
  /** In envelope order (documents.position). */
  documents: CompletionDocument[]
  /** completedSha256 must be null: a file cannot contain its own hash. */
  certificate: CertificateInput
  fonts: FontSet
  certificateOptions?: Omit<CertificateOptions, 'fonts'>
  completedAt: Date
  onWarning?: (message: string) => void
}

/**
 * Build the completed PDF: stamp each document, merge in order, append the certificate pages, set
 * metadata (Subject "Envelope <id>", CreationDate of the first original, then applyProvenance: Producer,
 * Creator, Keywords, ModDate = completion, XMP). Interactive form fields are flattened so values cannot change.
 * Throws PdfFlattenError when a document's form cannot be flattened safely (see flattenDocument): the
 * completed PDF is never produced with live or appearance-less widgets.
 */
export async function assembleCompletedPdf(input: AssembleInput): Promise<Uint8Array> {
  if (input.documents.length === 0) throw new RangeError('assembleCompletedPdf: no documents')
  const out = await PDFDocument.create()
  let created: Date | undefined
  for (const [index, d] of input.documents.entries()) {
    const doc = await flattenDocument(d.bytes, index, input.fonts, input.onWarning)
    created ??= doc.getCreationDate()
    await stampDocument(doc, d.items, { fonts: input.fonts, onWarning: input.onWarning })
    // Embedded fonts are only written on save, so serialize before copying pages across documents.
    const stamped = await PDFDocument.load(await doc.save(), { updateMetadata: false })
    for (const page of await out.copyPages(stamped, stamped.getPageIndices())) out.addPage(page)
  }
  const cert = await buildCertificate({ ...input.certificate, completedSha256: null }, { fonts: input.fonts, ...input.certificateOptions })
  const certDoc = await PDFDocument.load(cert.bytes, { updateMetadata: false })
  for (const page of await out.copyPages(certDoc, certDoc.getPageIndices())) out.addPage(page)

  out.setTitle(input.title)
  out.setSubject(`Envelope ${input.envelopeId}`)
  out.setCreationDate(created ?? input.completedAt)
  // Producer / Creator / Keywords / ModDate + XMP provenance. The source hash is the frozen original's
  // when the envelope has one document; a merged multi-document file has no single source.
  const docs = input.certificate.documents
  applyProvenance(out, {
    kind: 'envelope',
    envelopeId: input.envelopeId,
    documentHash: docs.length === 1 ? docs[0]!.sha256 : null,
    createdAt: input.completedAt,
    whiteLabel: input.certificateOptions?.whiteLabel,
    brandName: input.certificate.branding?.name,
  })
  return out.save()
}

/**
 * Load one original and flatten its interactive form (loadFlattened, strict): regenerated or existing
 * appearances are burned into the page before stamping, so fields with opaque backgrounds can never hide
 * a signature, and no live or appearance-less widget is ever published. Failure -> PdfFlattenError.
 */
async function flattenDocument(bytes: Uint8Array, index: number, fonts: FontSet, warn?: (m: string) => void): Promise<PDFDocument> {
  try {
    const { doc } = await loadFlattened(bytes, { fonts, mode: 'strict', onWarning: (m) => warn?.(`assembleCompletedPdf: document ${index + 1}: ${m}`) })
    return doc
  } catch (err) {
    if (err instanceof PdfEncryptedError || err instanceof PdfInvalidError) throw err
    throw new PdfFlattenError(index, `Document ${index + 1}: form fields cannot be flattened (${err instanceof Error ? err.message : String(err)})`, { cause: err })
  }
}
