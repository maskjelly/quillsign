import { LineCapStyle, PDFDocument, degrees, rgb, type PDFImage, type PDFPage } from 'pdf-lib'
import { EMPTY_FONT_SET, TextFontPicker, canEncode, encodableSubset, type FontSet } from './fonts'
import { displayToPdf, pageGeometry, type PageGeometry } from './geometry'
import { loadPdfForEditing } from './load'
import { DEFAULT_FONT_SIZE, TEXT_PAD, baselineOffset } from './text'

/** Something to draw on a page. Boxes are in display space (docs/ARCHITECTURE.md §6.1), page 0-based. */
export type StampItem =
  | { kind: 'image'; page: number; x: number; y: number; w: number; h: number; png: Uint8Array }
  | { kind: 'text'; page: number; x: number; y: number; w: number; h: number; text: string; fontSize: number }
  | { kind: 'check'; page: number; x: number; y: number; w: number; h: number }

export interface StampOptions {
  fonts?: FontSet
  /** Called for non-fatal problems (e.g. missing glyphs). Defaults to console.warn. */
  onWarning?: (message: string) => void
}

const TEXT_COLOR = rgb(0.05, 0.05, 0.08)
const CHECK_COLOR = rgb(17 / 255, 17 / 255, 17 / 255)

/**
 * Stamp items onto a PDF and return the new bytes. The original content is untouched; items are drawn
 * on top, rotated with the page. Throws PdfEncryptedError for encrypted PDFs (callers may fall back to
 * rebuildFromImages) and PdfInvalidError for unreadable ones.
 */
export async function stampPdf(original: Uint8Array, items: StampItem[], opts: StampOptions = {}): Promise<Uint8Array> {
  const doc = await loadPdfForEditing(original)
  await stampDocument(doc, items, opts)
  return doc.save()
}

/** Stamp onto an already loaded document (for pipelines that merge several documents). */
export async function stampDocument(doc: PDFDocument, items: StampItem[], opts: StampOptions = {}): Promise<void> {
  const warn = opts.onWarning ?? ((m: string) => console.warn(m))
  const fonts = new TextFontPicker(doc, opts.fonts ?? EMPTY_FONT_SET, warn)
  const images = new Map<Uint8Array, PDFImage>()
  const pages = doc.getPages()
  const geometry = new Map<number, PageGeometry>()

  for (const item of items) {
    const page = pages[item.page]
    if (!page) throw new RangeError(`stampPdf: page ${item.page} does not exist (document has ${pages.length})`)
    let g = geometry.get(item.page)
    if (!g) {
      g = pageGeometry(page)
      geometry.set(item.page, g)
    }
    switch (item.kind) {
      case 'image': {
        let img = images.get(item.png)
        if (!img) {
          img = await doc.embedPng(item.png)
          images.set(item.png, img)
        }
        // Anchor at the box's on-screen bottom-left corner, rotated to match the page's display rotation.
        const p = displayToPdf(g, item.x, item.y + item.h)
        page.drawImage(img, { x: p.x, y: p.y, width: item.w, height: item.h, rotate: degrees(g.rotation) })
        break
      }
      case 'text':
        await drawText(page, g, item, fonts)
        break
      case 'check':
        drawCheck(page, g, item)
        break
    }
  }
}

async function drawText(page: PDFPage, g: PageGeometry, item: Extract<StampItem, { kind: 'text' }>, fonts: TextFontPicker) {
  let text = item.text.trim()
  if (!text) return
  const size = item.fontSize > 0 ? item.fontSize : DEFAULT_FONT_SIZE
  const font = await fonts.pick(text)
  if (!canEncode(font, text)) text = encodableSubset(font, text)
  if (!text) return
  const p = displayToPdf(g, item.x + TEXT_PAD, item.y + baselineOffset(item.h, size))
  page.drawText(text, { x: p.x, y: p.y, size, font, color: TEXT_COLOR, rotate: degrees(g.rotation) })
}

/** Vector checkmark, same geometry as the MVP's checkmarkPng: polyline through the box. */
function drawCheck(page: PDFPage, g: PageGeometry, item: Extract<StampItem, { kind: 'check' }>) {
  const { w, h } = item
  const pt = (fx: number, fy: number) => `${(fx * w).toFixed(3)} ${(fy * h).toFixed(3)}`
  const path = `M ${pt(0.18, 0.54)} L ${pt(0.41, 0.76)} L ${pt(0.84, 0.24)}`
  // drawSvgPath's origin is the SVG top-left with y pointing down on screen.
  const origin = displayToPdf(g, item.x, item.y)
  page.drawSvgPath(path, {
    x: origin.x,
    y: origin.y,
    rotate: degrees(g.rotation),
    borderColor: CHECK_COLOR,
    borderWidth: 0.13 * Math.min(w, h),
    borderLineCap: LineCapStyle.Round,
  })
}
