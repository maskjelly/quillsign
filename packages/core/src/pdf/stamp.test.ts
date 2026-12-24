import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { PdfEncryptedError, PdfInvalidError } from './errors'
import { stampPdf } from './stamp'

// 1x1 transparent PNG.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

describe('stampPdf', () => {
  it('stamps image, text and check items and keeps the page count', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([612, 792])
    doc.addPage([612, 792])
    const out = await stampPdf(await doc.save(), [
      { kind: 'image', page: 0, x: 72, y: 100, w: 120, h: 40, png: PNG },
      { kind: 'text', page: 1, x: 72, y: 100, w: 200, h: 15.4, text: 'Dana Ruiz', fontSize: 11 },
      { kind: 'check', page: 1, x: 300, y: 100, w: 16, h: 16 },
    ])
    const reread = await PDFDocument.load(out)
    expect(reread.getPageCount()).toBe(2)
    expect(out.byteLength).toBeGreaterThan(1000)
  })

  it('rejects pages that do not exist', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    await expect(stampPdf(await doc.save(), [{ kind: 'check', page: 3, x: 0, y: 0, w: 10, h: 10 }])).rejects.toThrow(RangeError)
  })

  it('reports unreadable input as PdfInvalidError', async () => {
    await expect(stampPdf(new TextEncoder().encode('not a pdf'), [])).rejects.toBeInstanceOf(PdfInvalidError)
  })

  it('exports PdfEncryptedError for callers to fall back on', () => {
    expect(new PdfEncryptedError().name).toBe('PdfEncryptedError')
  })

})
