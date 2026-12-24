import {
  popGraphicsState, pushGraphicsState, setCharacterSpacing, type Color, type PDFDocument, type PDFImage, type PDFPage,
} from 'pdf-lib'
import type { Role, Typography } from './typography'

// A tiny top-down layout engine for the certificate: content is a list of rows (atomic, never split
// across pages); the flow paginates them and repeats a header row where asked (tables).

export interface Style {
  role: Role
  size: number
  color: Color
  /** Line box height; defaults to size × 1.37. */
  leading?: number
  /** Extra space between characters in points (overline labels). */
  tracking?: number
  upper?: boolean
}

export const leadingOf = (s: Style) => s.leading ?? s.size * 1.37

const prep = (s: Style, text: string) => (s.upper ? text.toUpperCase() : text).replace(/[\r\n\t]+/g, ' ')

export function textWidth(typo: Typography, s: Style, text: string): number {
  const t = prep(s, text)
  return typo.width(s.role, t, s.size) + (s.tracking ?? 0) * Math.max(0, [...t].length - 1)
}

/** Greedy word wrap; words longer than the line (emails, ids) are broken by characters. */
export function wrapText(typo: Typography, s: Style, text: string, width: number): string[] {
  const words = prep(s, text).split(/ +/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let line = ''
  const fits = (t: string) => textWidth(typo, s, t) <= width
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (fits(candidate)) {
      line = candidate
      continue
    }
    if (line) lines.push(line)
    line = ''
    if (fits(word)) {
      line = word
      continue
    }
    let chunk = ''
    for (const ch of word) {
      if (chunk && !fits(chunk + ch)) {
        lines.push(chunk)
        chunk = ''
      }
      chunk += ch
    }
    line = chunk
  }
  if (line) lines.push(line)
  return lines
}

/**
 * Wrap a separator-delimited token (IPv6 address) only after a separator, so no group is split
 * ("2001:db8:85a3::" / "8a2e:370:7334"). A group wider than the line falls back to wrapText.
 */
export function wrapAtSeparator(typo: Typography, s: Style, text: string, width: number, sep = ':'): string[] {
  const t = prep(s, text).trim()
  if (!t.includes(sep) || /\s/.test(t)) return wrapText(typo, s, t, width)
  const parts = t.split(sep).map((g, i, all) => (i < all.length - 1 ? g + sep : g)).filter(Boolean)
  const fits = (x: string) => textWidth(typo, s, x) <= width
  const lines: string[] = []
  let line = ''
  for (const part of parts) {
    if (fits(line + part)) {
      line += part
      continue
    }
    if (line) lines.push(line)
    if (fits(part)) {
      line = part
      continue
    }
    const broken = wrapText(typo, s, part, width)
    lines.push(...broken.slice(0, -1))
    line = broken.at(-1) ?? ''
  }
  if (line) lines.push(line)
  return lines
}

/** Draws on one page with top-down coordinates (y = distance from the top edge). */
export class Painter {
  readonly page: PDFPage
  private readonly typo: Typography
  private readonly height: number

  constructor(page: PDFPage, typo: Typography) {
    this.page = page
    this.typo = typo
    this.height = page.getHeight()
  }

  /** One line of text whose line box starts at `top`. */
  text(x: number, top: number, text: string, s: Style, align: 'left' | 'right' = 'left') {
    const t = prep(s, text)
    if (!t) return
    const { font, text: safe } = this.typo.resolve(s.role, t)
    const lead = leadingOf(s)
    const baseline = top + (lead + s.size * 0.7) / 2
    const w = align === 'right' ? textWidth(this.typo, s, t) : 0
    if (s.tracking) this.page.pushOperators(pushGraphicsState(), setCharacterSpacing(s.tracking))
    this.page.drawText(safe, { x: x - w, y: this.height - baseline, size: s.size, font, color: s.color })
    if (s.tracking) this.page.pushOperators(popGraphicsState())
  }

  rule(x1: number, x2: number, top: number, thickness: number, color: Color) {
    const y = this.height - top
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color })
  }

  rect(x: number, top: number, w: number, h: number, opts: { borderColor?: Color; borderWidth?: number; color?: Color; radius?: number }) {
    if (opts.radius) {
      const r = opts.radius
      const path = `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`
      this.page.drawSvgPath(path, { x, y: this.height - top, color: opts.color, borderColor: opts.borderColor, borderWidth: opts.borderWidth })
      return
    }
    this.page.drawRectangle({ x, y: this.height - top - h, width: w, height: h, ...opts })
  }

  svg(path: string, x: number, top: number, scale: number, opts: { color?: Color; borderColor?: Color; borderWidth?: number }) {
    this.page.drawSvgPath(path, { x, y: this.height - top, scale, ...opts })
  }

  /** Draw an image contained (aspect kept, centred) in the box. */
  image(img: PDFImage, x: number, top: number, w: number, h: number) {
    const k = Math.min(w / img.width, h / img.height)
    const iw = img.width * k
    const ih = img.height * k
    this.page.drawImage(img, { x: x + (w - iw) / 2, y: this.height - top - h + (h - ih) / 2, width: iw, height: ih })
  }
}

export interface Row {
  height: number
  /** `atPageTop` is true when the row is the first thing on its page (skip separators then). */
  draw(p: Painter, top: number, atPageTop: boolean): void
}

export interface FlowOptions {
  size: [number, number]
  margin: number
  /** Space reserved at the top of continuation pages (slim header). */
  continuationHeader: number
  /** Space reserved at the bottom of every page (footer). */
  footer: number
}

export class Flow {
  readonly pages: PDFPage[] = []
  private y = 0
  private readonly doc: PDFDocument
  private readonly typo: Typography
  readonly opts: FlowOptions
  /** Rows re-added at the top of a new page while a table is open. */
  private repeat: Row | null = null

  constructor(doc: PDFDocument, typo: Typography, opts: FlowOptions) {
    this.doc = doc
    this.typo = typo
    this.opts = opts
    this.newPage()
  }

  get width() { return this.opts.size[0] }
  get left() { return this.opts.margin }
  get right() { return this.opts.size[0] - this.opts.margin }
  get contentWidth() { return this.right - this.left }
  private get bottom() { return this.opts.size[1] - this.opts.margin - this.opts.footer }

  private newPage() {
    this.pages.push(this.doc.addPage(this.opts.size))
    this.y = this.opts.margin + (this.pages.length > 1 ? this.opts.continuationHeader : 0)
  }

  private painter() { return new Painter(this.pages.at(-1)!, this.typo) }

  /** Place a row, starting a new page first when it does not fit (rows taller than a page are clipped by nothing: they just overflow onto the margin). */
  add(row: Row) {
    if (this.y + row.height > this.bottom && this.y > this.topOfPage()) {
      this.newPage()
      if (this.repeat) this.place(this.repeat)
    }
    this.place(row)
  }

  /** Vertical gap; never carried over to the top of a new page. */
  space(h: number) {
    if (this.y + h > this.bottom) return
    this.y += h
  }

  /**
   * Keep `height` points of upcoming content together: start a new page now when it does not fit
   * (avoids orphaned section titles, and a closing block stranded alone on the last page). An open
   * table's repeated header is placed on the new page.
   */
  keepWithNext(height: number) {
    if (this.y + height > this.bottom && this.y > this.topOfPage()) {
      this.newPage()
      if (this.repeat) this.place(this.repeat)
    }
  }

  beginRepeat(row: Row) { this.repeat = row }
  endRepeat() { this.repeat = null }

  private topOfPage() { return this.opts.margin + (this.pages.length > 1 ? this.opts.continuationHeader : 0) }

  private place(row: Row) {
    row.draw(this.painter(), this.y, this.y <= this.topOfPage())
    this.y += row.height
  }

  /** Run `fn` on every page after layout (headers/footers that need the page count). */
  decorate(fn: (p: Painter, index: number, count: number) => void) {
    this.pages.forEach((page, i) => fn(new Painter(page, this.typo), i, this.pages.length))
  }
}
