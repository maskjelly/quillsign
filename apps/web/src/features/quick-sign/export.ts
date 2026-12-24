import { PdfEncryptedError, baselineOffset, rebuildFromImages, stampPdf, TEXT_PAD, type StampItem } from '@quillsign/core'
import { StandardFonts, PDFDocument, type PDFFont } from 'pdf-lib'
import type { Field } from '../../components/pdf/types'
import { dataUrlToBytes } from '../../lib/image'
import type { PDFDocumentProxy } from '../../lib/pdf'
import { TEXT_FONT } from '../../lib/text'

export interface ExportResult {
  bytes: Uint8Array
  /** True when the PDF was locked and had to be rebuilt from page images. */
  flattened: boolean
}

/**
 * Stamp the Quick Sign fields onto the PDF with the shared core stamper. Normally this keeps the
 * original document intact and only draws on top. If the PDF is encrypted/restricted (pdf-lib can't
 * edit those), rebuild it from rendered page images first so signing still works.
 * Everything happens in the browser: nothing here touches the network.
 */
export async function exportSigned(original: Uint8Array, pdf: PDFDocumentProxy, fields: Field[]): Promise<ExportResult> {
  const items = await toStampItems(fields)
  try {
    return { bytes: await stampPdf(original, items), flattened: false }
  } catch (err) {
    if (!(err instanceof PdfEncryptedError)) throw err
    const rebuilt = await rebuildFromImages(await renderPages(pdf))
    return { bytes: await stampPdf(rebuilt, items), flattened: true }
  }
}

async function toStampItems(fields: Field[]): Promise<StampItem[]> {
  const pngs = new Map<string, Uint8Array>() // one embedded image per distinct mark
  const png = (dataUrl: string) => {
    let bytes = pngs.get(dataUrl)
    if (!bytes) {
      bytes = dataUrlToBytes(dataUrl)
      pngs.set(dataUrl, bytes)
    }
    return bytes
  }
  const helvetica = await standardFont()
  const items: StampItem[] = []
  for (const f of fields) {
    const box = { page: f.page, x: f.x, y: f.y, w: f.w, h: f.h }
    switch (f.kind) {
      case 'signature':
      case 'initials':
        if (f.image) items.push({ kind: 'image', ...box, png: png(f.image) })
        break
      case 'check':
        items.push({ kind: 'check', ...box })
        break
      case 'text':
      case 'date': {
        const text = (f.text ?? '').trim()
        if (!text) break
        const size = f.fontSize ?? 12
        if (canEncode(helvetica, text)) items.push({ kind: 'text', ...box, text, fontSize: size })
        // Characters outside the standard PDF font (e.g. non-Latin scripts): draw as an image instead,
        // exactly like the MVP did, so no font file has to be downloaded.
        else items.push({ kind: 'image', ...box, png: png(textPng(text, size, f.w, f.h)) })
        break
      }
    }
  }
  return items
}

let helveticaPromise: Promise<PDFFont> | null = null
function standardFont() {
  helveticaPromise ??= PDFDocument.create().then((d) => d.embedFont(StandardFonts.Helvetica))
  return helveticaPromise
}

function canEncode(font: PDFFont, text: string) {
  try {
    font.encodeText(text)
    return true
  } catch {
    return false
  }
}

function textPng(text: string, size: number, w: number, h: number) {
  const k = 4
  const c = document.createElement('canvas')
  c.width = Math.ceil(w * k)
  c.height = Math.ceil(h * k)
  const ctx = c.getContext('2d')!
  ctx.scale(k, k)
  ctx.font = `${size}px ${TEXT_FONT}`
  ctx.fillStyle = '#0d0d14'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, TEXT_PAD, baselineOffset(h, size))
  return c.toDataURL('image/png')
}

/** Render every page to JPEG at 2.5x for the encrypted-PDF fallback (MVP behaviour). */
async function renderPages(pdf: PDFDocumentProxy) {
  const renderScale = 2.5
  const pages = []
  for (let i = 0; i < pdf.numPages; i++) {
    const jsPage = await pdf.getPage(i + 1)
    const vp1 = jsPage.getViewport({ scale: 1 })
    const vp = jsPage.getViewport({ scale: renderScale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(vp.width)
    canvas.height = Math.ceil(vp.height)
    await jsPage.render({ canvas, viewport: vp, background: '#ffffff' }).promise
    pages.push({ jpg: dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.92)), width: vp1.width, height: vp1.height })
  }
  return pages
}
