import type { FieldKind } from '@quillsign/core'
import { isTextLikeKind } from '../../../components/pdf/recipients'
import { LINE_FACTOR } from '../../../lib/text'
import type { PageSize } from '../../../components/pdf/types'

// Field geometry for the builder (display-space points, ARCHITECTURE §6.1). Defaults follow DESIGN §5.6
// (MVP sizing): signature 200×42, initials 90×30, checkbox 16×16, text-like boxes sized by font size.

export const DEFAULT_FONT_SIZE = 11
export const MIN_FONT = 6
export const MAX_FONT = 36

const TEXT_WIDTH: Partial<Record<FieldKind, number>> = { name: 150, email: 180, date_signed: 110, text: 150 }

export function defaultBox(kind: FieldKind): { w: number; h: number; fontSize: number | null } {
  if (kind === 'signature') return { w: 200, h: 42, fontSize: null }
  if (kind === 'initials') return { w: 90, h: 30, fontSize: null }
  if (kind === 'checkbox') return { w: 16, h: 16, fontSize: null }
  return { w: TEXT_WIDTH[kind] ?? 150, h: DEFAULT_FONT_SIZE * LINE_FACTOR, fontSize: DEFAULT_FONT_SIZE }
}

/** Where a new field goes for a click at (cx, cy): text where you click (like a cursor), others centred. */
export function placeAt(kind: FieldKind, cx: number, cy: number, page: PageSize) {
  const box = defaultBox(kind)
  const x = isTextLikeKind(kind) ? cx - 2 : cx - box.w / 2
  const y = cy - box.h / 2
  return { ...box, ...clampBox({ x, y, w: box.w, h: box.h }, page) }
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export function clampBox(b: { x: number; y: number; w: number; h: number }, page: PageSize) {
  const w = clamp(b.w, 8, page.width)
  const h = clamp(b.h, 8, page.height)
  return { x: clamp(b.x, 0, page.width - w), y: clamp(b.y, 0, page.height - h), w, h }
}

export const defaultRequired = (kind: FieldKind) => kind !== 'checkbox'
