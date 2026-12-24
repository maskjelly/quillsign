import { PDFDocument } from 'pdf-lib'
import type { CertificateInput } from './api/certificate'
import type { Field } from './api/envelopes'
import { buildCertificate, type CertificateOptions } from './certificate/build'
import type { FontSet } from './pdf/fonts'
import { loadPdfForEditing } from './pdf/load'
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
 * metadata (Producer Quillsign, Subject "Envelope <id>", Keywords quillsign:<id>, CreationDate of the
 * first original, ModDate = completion). Interactive form fields are flattened so values cannot change.
 */
export async function assembleCompletedPdf(input: AssembleInput): Promise<Uint8Array> {
  if (input.documents.length === 0) throw new RangeError('assembleCompletedPdf: no documents')
  const out = await PDFDocument.create()
  let created: Date | undefined
  for (const d of input.documents) {
    const doc = await loadPdfForEditing(d.bytes)
    created ??= doc.getCreationDate()
    flattenForms(doc, input.onWarning)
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
  out.setKeywords(['quillsign', `quillsign:${input.envelopeId}`])
  out.setProducer('Quillsign')
  out.setCreator('Quillsign')
  out.setCreationDate(created ?? input.completedAt)
  out.setModificationDate(input.completedAt)
  return out.save()
}

function flattenForms(doc: PDFDocument, warn?: (m: string) => void) {
  try {
    const form = doc.getForm()
    if (form.getFields().length > 0) form.flatten()
  } catch (err) {
    warn?.(`assembleCompletedPdf: could not flatten form fields (${err instanceof Error ? err.message : String(err)})`)
  }
}
