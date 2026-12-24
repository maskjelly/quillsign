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

export interface ParsedFont { hasGlyphForCodePoint(cp: number): boolean }

type Fontkit = Parameters<PDFDocument['registerFontkit']>[0] & { create(bytes: Uint8Array): ParsedFont }

let fontkitPromise: Promise<Fontkit> | null = null

/** Lazily import @pdf-lib/fontkit (only needed for embedded TrueType fonts). */
export function loadFontkit(): Promise<Fontkit> {
  fontkitPromise ??= import('@pdf-lib/fontkit').then((m) => m.default as unknown as Fontkit)
  return fontkitPromise
}

const parsedCache = new WeakMap<Uint8Array, ParsedFont>()

/** Parse font bytes once per byte array (coverage checks only; embedding is done by pdf-lib). */
export async function parseFont(bytes: Uint8Array): Promise<ParsedFont> {
  let font = parsedCache.get(bytes)
  if (!font) {
    font = (await loadFontkit()).create(bytes)
    parsedCache.set(bytes, font)
  }
  return font
}

/**
 * OpenType features for embedded text. pdf-lib places glyphs by advance only (no GPOS mark offsets) and
 * builds ToUnicode from each glyph's code points, so decomposing (ccmp) or ligating features would put
 * marks in the wrong place and break copy/paste of names. Callers NFC-normalize text first so
 * precomposed glyphs (e.g. Vietnamese ị) are used.
 */
export const TEXT_FEATURES = { ccmp: false, liga: false, clig: false, calt: false, rlig: false } as const

/** True when every code point of `text` has a glyph in `font`. */
export function covers(font: ParsedFont, text: string): boolean {
  for (const ch of text) if (!font.hasGlyphForCodePoint(ch.codePointAt(0) ?? 0)) return false
  return true
}

/** Picks and embeds fonts lazily per document: Helvetica first, then the best-covering unicode font. */
export class TextFontPicker {
  private helvetica: PDFFont | null = null
  private readonly embedded = new Map<number, PDFFont>()
  private parsed: ParsedFont[] | null = null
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
    this.doc.registerFontkit(await loadFontkit())
    this.parsed = await Promise.all(this.fonts.unicode.map(parseFont))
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
      font = await this.doc.embedFont(this.fonts.unicode[best]!, { subset: true, features: TEXT_FEATURES })
      this.embedded.set(best, font)
    }
    return font
  }
}

/** Removes characters Helvetica (WinAnsi) cannot encode; used only when no unicode font is available. */
export function encodableSubset(font: PDFFont, text: string): string {
  return [...text].filter((ch) => canEncode(font, ch)).join('')
}
