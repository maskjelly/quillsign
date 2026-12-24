import { PDFDocument } from 'pdf-lib'

export interface RasterPage {
  /** JPEG bytes of the rendered page. */
  jpg: Uint8Array
  /** Displayed page size in points (pdf.js viewport at scale 1). */
  width: number
  height: number
}

/**
 * Build a new PDF from page images (fallback for encrypted PDFs that pdf-lib cannot edit; the browser
 * renders the pages with pdf.js). The result has rotation 0 and display space == page space, so
 * stampPdf can be applied to it with the same display-space items.
 */
export async function rebuildFromImages(pages: RasterPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const p of pages) {
    const jpg = await doc.embedJpg(p.jpg)
    const page = doc.addPage([p.width, p.height])
    page.drawImage(jpg, { x: 0, y: 0, width: p.width, height: p.height })
  }
  return doc.save()
}
