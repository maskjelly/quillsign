/** The PDF is encrypted / restricted; pdf-lib cannot edit it (server: 422 pdf_encrypted). */
export class PdfEncryptedError extends Error {
  constructor(message = 'This PDF is encrypted and cannot be edited.') {
    super(message)
    this.name = 'PdfEncryptedError'
  }
}

/** The bytes are not a readable PDF (server: 422 pdf_invalid). */
export class PdfInvalidError extends Error {
  constructor(message = 'This file is not a readable PDF.') {
    super(message)
    this.name = 'PdfInvalidError'
  }
}
