import {
  PdfEncryptedError,
  applyProvenance,
  baselineOffset,
  covers,
  loadFlattened,
  parseFont,
  rebuildFromImages,
  sha256Hex,
  stampDocument,
  TEXT_PAD,
  type FontSet,
  type StampItem,
} from '@quillsign/core'
import { StandardFonts, PDFDocument, type PDFFont } from 'pdf-lib'
// Noto Sans (SIL OFL 1.1, packages/core/assets/fonts) as a static asset URL: it is fetched only when a
// text field holds characters Helvetica cannot encode, from this site, and carries nothing about the document.
import notoSansUrl from '../../../../../packages/core/assets/fonts/NotoSans-Regular.ttf?url'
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
 * original document intact and only draws on top (an interactive form is flattened first, see below). If the PDF is encrypted/restricted (pdf-lib can't
 * edit those), rebuild it from rendered page images first so signing still works.
 * Everything happens in the browser: nothing here touches the network.
 */
export async function exportSigned(original: Uint8Array, pdf: PDFDocumentProxy, fields: Field[]): Promise<ExportResult> {
  const { items, fonts } = await toStampItems(fields)
  // Provenance records the SHA-256 of the file as uploaded (WebCrypto, local), even when it is rebuilt.
  const documentHash = await sha256Hex(original)
  const stamp = async (source: Uint8Array) => {
    // Fillable PDFs: burn the form's widgets into the page first. Viewers draw widgets above the page
    // content, so a field with a background would otherwise hide signatures and text stamped over it.
    // Values already in the form are kept as static text. Lenient: a broken form never blocks signing.
    const { doc } = await loadFlattened(source, { fonts, mode: 'lenient', onWarning: (m) => console.warn(`Quick Sign: ${m}`) })
    await stampDocument(doc, items, { fonts })
    applyProvenance(doc, { kind: 'quick-sign', documentHash })
    return doc.save()
  }
  try {
    return { bytes: await stamp(original), flattened: false }
  } catch (err) {
    if (!(err instanceof PdfEncryptedError)) throw err
    const rebuilt = await rebuildFromImages(await renderPages(pdf))
    return { bytes: await stamp(rebuilt), flattened: true }
  }
}

async function toStampItems(fields: Field[]): Promise<{ items: StampItem[]; fonts: FontSet }> {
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
  let noto: Uint8Array | null = null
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
        if (canEncode(helvetica, text)) {
          items.push({ kind: 'text', ...box, text, fontSize: size })
          break
        }
        // Outside WinAnsi (Greek, Cyrillic, Vietnamese, Latin extended…): real, selectable text in an
        // embedded subset of Noto Sans. Scripts Noto Sans doesn't cover (e.g. CJK, Arabic) still fall
        // back to an image of the text, like the MVP, so nothing ever renders as empty boxes.
        const font = await unicodeFont()
        if (font && covers(font.parsed, text.normalize('NFC'))) {
          noto = font.bytes
          items.push({ kind: 'text', ...box, text, fontSize: size })
        } else items.push({ kind: 'image', ...box, png: png(textPng(text, size, f.w, f.h)) })
        break
      }
    }
  }
  return { items, fonts: { unicode: noto ? [noto] : [] } }
}

let notoPromise: Promise<{ bytes: Uint8Array; parsed: Awaited<ReturnType<typeof parseFont>> } | null> | null = null
/** Noto Sans, fetched once per page load and only when needed; null (image fallback) if it can't load. */
function unicodeFont() {
  notoPromise ??= fetch(notoSansUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`font ${r.status}`)
      return r.arrayBuffer()
    })
    .then(async (buf) => {
      const bytes = new Uint8Array(buf)
      return { bytes, parsed: await parseFont(bytes) }
    })
    .catch((err) => {
      console.warn('Quick Sign: unicode font unavailable, drawing such text as an image', err)
      notoPromise = null
      return null
    })
  return notoPromise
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
