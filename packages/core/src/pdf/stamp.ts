import {
  LineCapStyle, LineJoinStyle, PDFDocument, concatTransformationMatrix, drawObject, lineTo, moveTo,
  popGraphicsState, pushGraphicsState, rgb, setLineCap, setLineJoin, setLineWidth, setStrokingColor, stroke,
  type PDFImage, type PDFPage,
} from 'pdf-lib'
import { EMPTY_FONT_SET, TextFontPicker, canEncode, encodableSubset, type FontSet } from './fonts'
import { displayToPdf, pageGeometry, uprightMatrix, type PageGeometry } from './geometry'
import { loadPdfForEditing } from './load'
import { DEFAULT_FONT_SIZE, MIN_FIT_FONT_SIZE, TEXT_PAD, baselineOffset } from './text'

/** Something to draw on a page. Boxes are in display space (docs/ARCHITECTURE.md §6.1), page 0-based. */
export type StampItem =
  | {
      kind: 'image'; page: number; x: number; y: number; w: number; h: number; png: Uint8Array
      /** 'fill' stretches to the box (Quick Sign, MVP); 'contain' keeps the aspect ratio, centred. Default 'fill'. */
      fit?: 'fill' | 'contain'
    }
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
 * Stamp items onto a PDF and return the new bytes. The original content is untouched (pdf-lib wraps it
 * in q … Q, so a page that leaves the CTM modified cannot displace the stamps; tested); items are
 * drawn on top, upright as displayed, for any /Rotate and CropBox. Throws PdfEncryptedError for
 * encrypted PDFs (callers may fall back to rebuildFromImages) and PdfInvalidError for unreadable ones.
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
    if (![item.x, item.y, item.w, item.h].every(Number.isFinite) || item.w <= 0 || item.h <= 0) {
      throw new RangeError(`stampPdf: invalid box on page ${item.page}`)
    }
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
        drawImage(page, g, item, img)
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

function drawImage(page: PDFPage, g: PageGeometry, item: Extract<StampItem, { kind: 'image' }>, img: PDFImage) {
  let { x, y, w, h } = item
  if (item.fit === 'contain' && img.width > 0 && img.height > 0) {
    const scale = Math.min(w / img.width, h / img.height)
    const cw = img.width * scale
    const ch = img.height * scale
    x += (w - cw) / 2
    y += (h - ch) / 2
    w = cw
    h = ch
  }
  const name = page.node.newXObject('Image', img.ref)
  // Unit square -> box: origin at the box's on-screen bottom-left, axes along the screen's right/up.
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...uprightMatrix(g, x, y + h)),
    concatTransformationMatrix(w, 0, 0, h, 0, 0),
    drawObject(name),
    popGraphicsState(),
  )
}

async function drawText(page: PDFPage, g: PageGeometry, item: Extract<StampItem, { kind: 'text' }>, fonts: TextFontPicker) {
  // Fields are single-line: fold line breaks and tabs into spaces.
  let text = item.text.normalize('NFC').replace(/[\r\n\t\v\f\u2028\u2029]+/g, ' ').trim()
  if (!text) return
  const font = await fonts.pick(text)
  if (!canEncode(font, text)) text = encodableSubset(font, text)
  if (!text) return
  let size = item.fontSize > 0 ? item.fontSize : DEFAULT_FONT_SIZE
  // Shrink (never grow) so the text stays inside its box; below the minimum it is allowed to overflow.
  const available = item.w - 2 * TEXT_PAD
  const width = font.widthOfTextAtSize(text, size)
  if (available > 0 && width > available) size = Math.max(MIN_FIT_FONT_SIZE, size * (available / width))
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...uprightMatrix(g, item.x + TEXT_PAD, item.y + baselineOffset(item.h, size))))
  page.drawText(text, { x: 0, y: 0, size, font, color: TEXT_COLOR })
  page.pushOperators(popGraphicsState())
}

/** Checkmark polyline as fractions of the box (MVP checkmarkPng geometry), display space, y down. */
export const CHECK_POINTS: readonly (readonly [number, number])[] = [[0.18, 0.54], [0.41, 0.76], [0.84, 0.24]]

/** Vector checkmark: each vertex is mapped with displayToPdf, so it is correct for any rotation. */
function drawCheck(page: PDFPage, g: PageGeometry, item: Extract<StampItem, { kind: 'check' }>) {
  const pts = CHECK_POINTS.map(([fx, fy]) => displayToPdf(g, item.x + fx * item.w, item.y + fy * item.h))
  const [first, ...rest] = pts
  page.pushOperators(
    pushGraphicsState(),
    setStrokingColor(CHECK_COLOR),
    setLineWidth(0.13 * Math.min(item.w, item.h)),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    moveTo(first!.x, first!.y),
    ...rest.map((p) => lineTo(p.x, p.y)),
    stroke(),
    popGraphicsState(),
  )
}

