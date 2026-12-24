import { StandardFonts, type PDFDocument, type PDFFont } from 'pdf-lib'

/**
 * Font bytes supplied by the caller (loading differs per runtime, docs/ARCHITECTURE.md §6.3).
 * `unicode` fonts are tried in order for text Helvetica cannot encode.
 */
export interface FontSet {
  unicode: Uint8Array[]
  display?: Uint8Array
  ui?: Uint8Array
  uiMedium?: Uint8Array
  mono?: Uint8Array
}

export const EMPTY_FONT_SET: FontSet = { unicode: [] }

export function canEncode(font: PDFFont, text: string): boolean {
  try {
    font.encodeText(text)
    return true
  } catch {
    return false
  }
}

/** Picks and embeds fonts lazily per document: Helvetica first, then the best-covering unicode font. */
export class TextFontPicker {
  private helvetica: PDFFont | null = null
  private readonly embedded = new Map<number, PDFFont>()
  private parsed: { hasGlyphForCodePoint(cp: number): boolean }[] | null = null
  private readonly doc: PDFDocument
  private readonly fonts: FontSet
  private readonly warn: (msg: string) => void

  constructor(doc: PDFDocument, fonts: FontSet, warn: (msg: string) => void) {
    this.doc = doc
    this.fonts = fonts
    this.warn = warn
  }

  /** fontkit is large: load it only when unicode fonts were actually supplied (keeps Quick Sign lean). */
  private async unicodeFonts() {
    if (this.parsed) return this.parsed
    if (this.fonts.unicode.length === 0) return (this.parsed = [])
    const fontkit = (await import('@pdf-lib/fontkit')).default
    this.doc.registerFontkit(fontkit)
    this.parsed = this.fonts.unicode.map((bytes) => fontkit.create(bytes))
    return this.parsed
  }

  async pick(text: string): Promise<PDFFont> {
    this.helvetica ??= await this.doc.embedFont(StandardFonts.Helvetica)
    if (canEncode(this.helvetica, text)) return this.helvetica
    const parsed = await this.unicodeFonts()
    if (parsed.length === 0) {
      this.warn('stampPdf: text has characters outside Helvetica and no unicode font was supplied')
      return this.helvetica
    }
    const codePoints = [...text].map((ch) => ch.codePointAt(0) ?? 0)
    let best = 0
    let bestCoverage = -1
    for (const [i, font] of parsed.entries()) {
      const coverage = codePoints.filter((cp) => font.hasGlyphForCodePoint(cp)).length
      if (coverage > bestCoverage) {
        best = i
        bestCoverage = coverage
      }
      if (coverage === codePoints.length) break
    }
    if (bestCoverage < codePoints.length) this.warn('stampPdf: some characters are not covered by any supplied font')
    let font = this.embedded.get(best)
    if (!font) {
      font = await this.doc.embedFont(this.fonts.unicode[best]!, { subset: true })
      this.embedded.set(best, font)
    }
    return font
  }
}

/** Removes characters Helvetica (WinAnsi) cannot encode; used only when no unicode font is available. */
export function encodableSubset(font: PDFFont, text: string): string {
  return [...text].filter((ch) => canEncode(font, ch)).join('')
}
