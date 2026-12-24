import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Field } from '../types'
import { checkmarkPng, dataUrlToBytes } from './image'
import { TEXT_FONT, TEXT_PAD, baselineOffset } from './text'

export interface ExportResult {
  bytes: Uint8Array
  /** True when the PDF was locked and had to be rebuilt from page images. */
  flattened: boolean
}

/**
 * Stamp the fields onto the PDF. Normally this keeps the original document
 * intact and only draws on top. If the PDF is encrypted/restricted (pdf-lib
 * can't edit those), fall back to rebuilding it from rendered page images so
 * signing still works.
 */
export async function exportSigned(original: Uint8Array, pdf: PDFDocumentProxy, fields: Field[]): Promise<ExportResult> {
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(original, { updateMetadata: false })
  } catch (err) {
    if (err instanceof Error && /encrypt/i.test(err.message)) {
      return { bytes: await exportFlattened(pdf, fields), flattened: true }
    }
    throw err
  }

  const stamp = await makeStamper(doc)
  for (const f of fields) {
    const page = doc.getPage(f.page)
    const vp = (await pdf.getPage(f.page + 1)).getViewport({ scale: 1 })
    // Map a point in displayed-page space to PDF user space; handles /Rotate and crop box offsets.
    const toPdf = (x: number, y: number) => {
      const [px, py] = vp.convertToPdfPoint(x, y)
      return { x: px, y: py }
    }
    await stamp(page, f, toPdf, vp.rotation)
  }
  return { bytes: await doc.save(), flattened: false }
}

async function exportFlattened(pdf: PDFDocumentProxy, fields: Field[]) {
  const doc = await PDFDocument.create()
  const stamp = await makeStamper(doc)
  const renderScale = 2.5
  for (let i = 0; i < pdf.numPages; i++) {
    const jsPage = await pdf.getPage(i + 1)
    const vp1 = jsPage.getViewport({ scale: 1 })
    const vp = jsPage.getViewport({ scale: renderScale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(vp.width)
    canvas.height = Math.ceil(vp.height)
    await jsPage.render({ canvas, viewport: vp, background: '#ffffff' }).promise
    const jpg = await doc.embedJpg(dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.92)))
    const page = doc.addPage([vp1.width, vp1.height])
    page.drawImage(jpg, { x: 0, y: 0, width: vp1.width, height: vp1.height })
    const toPdf = (x: number, y: number) => ({ x, y: vp1.height - y })
    for (const f of fields.filter((f) => f.page === i)) await stamp(page, f, toPdf, 0)
  }
  return doc.save()
}

type ToPdf = (x: number, y: number) => { x: number; y: number }

async function makeStamper(doc: PDFDocument) {
  const font: PDFFont = await doc.embedFont(StandardFonts.Helvetica)
  const images = new Map<string, PDFImage>()
  const image = async (dataUrl: string) => {
    let img = images.get(dataUrl)
    if (!img) {
      img = await doc.embedPng(dataUrlToBytes(dataUrl))
      images.set(dataUrl, img)
    }
    return img
  }

  const drawImageBox = async (page: PDFPage, f: Field, dataUrl: string, toPdf: ToPdf, rotation: number) => {
    // Anchor at the box's on-screen bottom-left corner, rotated to match the page's display rotation.
    const p = toPdf(f.x, f.y + f.h)
    page.drawImage(await image(dataUrl), { x: p.x, y: p.y, width: f.w, height: f.h, rotate: degrees(rotation) })
  }

  return async (page: PDFPage, f: Field, toPdf: ToPdf, rotation: number) => {
    switch (f.kind) {
      case 'signature':
      case 'initials':
        if (f.image) await drawImageBox(page, f, f.image, toPdf, rotation)
        return
      case 'check':
        await drawImageBox(page, f, checkmarkPng(), toPdf, rotation)
        return
      case 'text':
      case 'date': {
        const text = (f.text ?? '').trim()
        if (!text) return
        const size = f.fontSize ?? 12
        if (canEncode(font, text)) {
          const p = toPdf(f.x + TEXT_PAD, f.y + baselineOffset(f.h, size))
          page.drawText(text, { x: p.x, y: p.y, size, font, color: rgb(0.05, 0.05, 0.08), rotate: degrees(rotation) })
        } else {
          // Characters outside the standard PDF font (e.g. non-Latin scripts): draw as an image instead.
          await drawImageBox(page, f, textPng(text, size, f.w, f.h), toPdf, rotation)
        }
        return
      }
    }
  }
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
