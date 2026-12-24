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
 * 1.5px border, type icon + label, initials chip top-left, required marker top-right. Read-only by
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
  const iconSize = Math.max(10, Math.min(18, f.h * scale * 0.55))
  const showText = !compact && f.kind !== 'checkbox' && f.w * scale > 54
  return (
    <div
      {...rest}
      className={`qs-rfield qs-rfield-${f.kind}${cycled ? ' cycled' : ''}${selected ? ' selected' : ''}${compact ? ' compact' : ''}${className ? ` ${className}` : ''}`}
      style={boxStyle}
    >
      {!compact && f.h * scale >= 12 && (
        <span className="qs-rfield-chip" aria-hidden>
          {initials}
        </span>
      )}
      <span className="qs-rfield-face">
        <FieldKindIcon kind={f.kind} size={iconSize} />
        {showText && <span className="qs-rfield-label">{f.label?.trim() || meta.label}</span>}
      </span>
      {f.required && !compact && f.kind !== 'name' && f.kind !== 'email' && f.kind !== 'date_signed' && (
        <span className="qs-rfield-required" aria-hidden>
          *
        </span>
      )}
      {children}
    </div>
  )
}
