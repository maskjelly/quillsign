export type FieldKind = 'signature' | 'initials' | 'text' | 'date' | 'check'

/**
 * A field placed on a page. Coordinates are in PDF points of the page as it
 * is displayed (pdf.js viewport at scale 1, origin top-left), so they don't
 * depend on zoom.
 */
export interface Field {
  id: string
  kind: FieldKind
  page: number // 0-based
  x: number
  y: number
  w: number
  h: number
  image?: string // PNG data URL (signature / initials)
  text?: string // text / date
  fontSize?: number // text / date, in points
}

export interface PageSize {
  width: number
  height: number
}

export interface SavedMark {
  dataUrl: string
  aspect: number // width / height
}

export type MarkKind = 'signature' | 'initials'
