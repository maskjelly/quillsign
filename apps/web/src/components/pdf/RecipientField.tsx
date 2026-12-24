import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import type { FieldKind } from '@quillsign/core'
import { FieldKindIcon } from './FieldKindIcon'
import { FIELD_KIND_META, recipientColorStyle } from './recipients'
import './fields.css'

export interface RecipientFieldBox {
  kind: FieldKind
  x: number
  y: number
  w: number
  h: number
  required?: boolean
  label?: string | null
}

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  field: RecipientFieldBox
  scale: number
  colorIndex: number
  initials: string
  /** Recipient colour slot is reused (more than 8 recipients): dashed border. */
  cycled?: boolean
  selected?: boolean
  /** Very small renderings (thumbnails): hide the label text, keep icon + chip. */
  compact?: boolean
  /** Extra content inside the box (handles in the builder). */
  children?: ReactNode
}

/**
 * A recipient-coloured field drawn on a PDF page (DESIGN.md §3.3, §4.7 builder mode): colour fill,
 * 1.5px border, type icon + label, initials chip top-left (outside the box when it is tiny), required dot top-right. Read-only by
 * itself; the builder wraps it with drag/resize handles. Must be rendered inside .qs-on-page.
 */
export function RecipientField({ field: f, scale, colorIndex, initials, cycled, selected, compact, children, className, style, ...rest }: Props) {
  const meta = FIELD_KIND_META[f.kind]
  const boxStyle: CSSProperties = {
    ...recipientColorStyle(colorIndex),
    left: f.x * scale,
    top: f.y * scale,
    width: f.w * scale,
    height: f.h * scale,
    ...style,
  }
  const boxH = f.h * scale
  // 14px type icon (DESIGN.md §3.3), smaller only when the box itself is tiny: it must fit inside the
  // border (2 × 1.5px) with a hair of room, or overflow: hidden clips it.
  const iconSize = Math.max(8, Math.min(14, boxH - 4))
  const showText = !compact && f.kind !== 'checkbox' && f.w * scale > 54 && boxH >= 11
  // Label 12px (§3.3), shrinking with very short boxes so it never spills out of them.
  const labelSize = Math.max(8, Math.min(12, boxH * 0.66))
  // Zoomed-out pages (previews, phones): smaller chip, label and dot so the chrome stays in proportion to the box.
  const dense = !compact && scale < 0.9
  // On tiny boxes (under 16px tall or 20px wide) the 16px chip, which overlaps the box by 6px, would hide most of
  // it; dropping it would leave colour as the only recipient cue. Move it outside, just above the top-left corner (#184).
  const chipOutside = !compact && (boxH < 16 || f.w * scale < 20)
  return (
    <div
      {...rest}
      className={`qs-rfield qs-rfield-${f.kind}${cycled ? ' cycled' : ''}${selected ? ' selected' : ''}${compact ? ' compact' : ''}${dense ? ' dense' : ''}${chipOutside ? ' chip-outside' : ''}${className ? ` ${className}` : ''}`}
      style={boxStyle}
    >
      {!compact && (
        <span className="qs-rfield-chip" aria-hidden>
          {initials}
        </span>
      )}
      <span className="qs-rfield-face">
        <FieldKindIcon kind={f.kind} size={iconSize} />
        {showText && <span className="qs-rfield-label" style={labelSize < 12 ? { fontSize: labelSize } : undefined}>{f.label?.trim() || meta.label}</span>}
      </span>
      {f.required && !compact && f.kind !== 'name' && f.kind !== 'email' && f.kind !== 'date_signed' && (
        <span className="qs-rfield-required" aria-hidden />
      )}
      {children}
    </div>
  )
}
