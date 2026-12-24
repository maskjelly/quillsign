import { PDFDocument } from 'pdf-lib'
import { PdfEncryptedError, PdfInvalidError } from './errors'

/** Load a PDF for editing. Throws PdfEncryptedError / PdfInvalidError instead of pdf-lib's errors. */
export async function loadPdfForEditing(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (err) {
    if (err instanceof Error && /encrypt/i.test(err.message)) throw new PdfEncryptedError()
    throw new PdfInvalidError(err instanceof Error ? `This file is not a readable PDF: ${err.message}` : undefined)
  }
}
