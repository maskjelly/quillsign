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

/**
 * A document's interactive form could not be flattened safely during completion (no regenerated or
 * trustworthy existing appearance for every widget). Completion must not publish the PDF: the server's
 * completion run fails and the retry job records the attempt (completion_attempts) instead.
 */
export class PdfFlattenError extends Error {
  readonly documentIndex: number
  constructor(documentIndex: number, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'PdfFlattenError'
    this.documentIndex = documentIndex
  }
}
