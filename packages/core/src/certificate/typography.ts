import { StandardFonts, type PDFDocument, type PDFFont } from 'pdf-lib'
import { TEXT_FEATURES, canEncode, covers, loadFontkit, parseFont, type FontSet, type ParsedFont } from '../pdf/fonts'

// Certificate fonts (DESIGN.md §5.13, ARCHITECTURE §6.3): Inter Display SemiBold (title), Inter
// Regular/SemiBold, Geist Mono, embedded as subsets; each falls back to a standard PDF font when its bytes are missing.
// Any string a role font cannot render is drawn with the first unicode font that covers it, so names in
// Greek, Cyrillic, Vietnamese… print correctly; nothing ever throws for an unencodable character.

export type Role = 'display' | 'ui' | 'uiMedium' | 'mono'

const STANDARD: Record<Role, StandardFonts> = {
  display: StandardFonts.HelveticaBold,
  ui: StandardFonts.Helvetica,
  uiMedium: StandardFonts.HelveticaBold,
  mono: StandardFonts.Courier,
}

interface Face { font: PDFFont; parsed: ParsedFont | null }

export interface Resolved { font: PDFFont; text: string }

export class Typography {
  private readonly faces = new Map<Role, Face>()
  private readonly unicode: Face[] = []
  private readonly doc: PDFDocument
  private readonly fonts: FontSet

  private constructor(doc: PDFDocument, fonts: FontSet) {
    this.doc = doc
    this.fonts = fonts
  }

  static async create(doc: PDFDocument, fonts: FontSet): Promise<Typography> {
    const t = new Typography(doc, fonts)
    await t.init()
    return t
  }

  private async embed(bytes: Uint8Array): Promise<Face> {
    const font = await this.doc.embedFont(bytes, { subset: true, features: TEXT_FEATURES })
    return { font, parsed: await parseFont(bytes) }
  }

  private async init() {
    const custom = [this.fonts.display, this.fonts.ui, this.fonts.uiMedium, this.fonts.mono, ...this.fonts.unicode]
    if (custom.some(Boolean)) this.doc.registerFontkit(await loadFontkit())
    for (const role of Object.keys(STANDARD) as Role[]) {
      const bytes = this.fonts[role]
      let face: Face | null = null
      if (bytes) {
        try {
          face = await this.embed(bytes)
        } catch {
          face = null // corrupt font bytes: fall back to the standard font below
        }
      }
      this.faces.set(role, face ?? { font: await this.doc.embedFont(STANDARD[role]), parsed: null })
    }
    for (const bytes of this.fonts.unicode) {
      try {
        this.unicode.push(await this.embed(bytes))
      } catch {
        // ignore unusable fallback fonts
      }
    }
  }

  /** Font + (possibly sanitized) text to draw `text` in `role`. */
  resolve(role: Role, text: string): Resolved {
    const face = this.faces.get(role)!
    if (this.renders(face, text)) return { font: face.font, text }
    const fallback = this.unicode.find((u) => this.renders(u, text))
    if (fallback) return { font: fallback.font, text }
    if (face.parsed) return { font: face.font, text } // missing glyphs become .notdef boxes, never a crash
    return { font: face.font, text: [...text].map((ch) => (canEncode(face.font, ch) ? ch : '?')).join('') }
  }

  private renders(face: Face, text: string): boolean {
    return face.parsed ? covers(face.parsed, text) : canEncode(face.font, text)
  }

  width(role: Role, text: string, size: number): number {
    const r = this.resolve(role, text)
    return r.font.widthOfTextAtSize(r.text, size)
  }
}
