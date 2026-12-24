import { X } from 'lucide-react'
import { useRef } from 'react'
import { RecipientField } from '../../../components/pdf/RecipientField'
import { FIELD_KIND_META, isTextLikeKind } from '../../../components/pdf/recipients'
import type { PageSize } from '../../../components/pdf/types'
import { LINE_FACTOR } from '../../../lib/text'
import type { DraftField } from '../model'
import { clamp, MAX_FONT, MIN_FONT } from './placement'

interface Props {
  field: DraftField
  page: PageSize
  scale: number
  colorIndex: number
  initials: string
  recipientName: string
  cycled: boolean
  selected: boolean
  onSelect: () => void
  onChange: (patch: Partial<DraftField>) => void
  onDelete: () => void
}

/**
 * A placed field in the builder (DESIGN.md §4.7 `builder` mode): recipient colours + initials chip,
 * drag to move, corner handle to resize, × to delete, focusable for keyboard nudging. The placement
 * interaction is the MVP's (pointer capture, clamped to the page).
 */
export function BuilderFieldBox({ field: f, page, scale, colorIndex, initials, recipientName, cycled, selected, onSelect, onChange, onDelete }: Props) {
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; f: DraftField; moved: boolean } | null>(null)

  const start = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, sx: e.clientX, sy: e.clientY, f, moved: false }
    onSelect()
  }

  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.sx) / scale
    const dy = (e.clientY - d.sy) / scale
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 1) return
    d.moved = true
    const o = d.f
    if (d.mode === 'move') {
      onChange({ x: clamp(o.x + dx, 0, page.width - o.w), y: clamp(o.y + dy, 0, page.height - o.h) })
    } else if (o.kind === 'checkbox') {
      const s = clamp(Math.max(o.w + dx, o.h + dy), 10, Math.min(page.width - o.x, page.height - o.y, 60))
      onChange({ w: s, h: s })
    } else if (isTextLikeKind(o.kind)) {
      // Height drives the font size (MVP behaviour); width is free.
      const h = clamp(o.h + dy, MIN_FONT * LINE_FACTOR, Math.min(MAX_FONT * LINE_FACTOR, page.height - o.y))
      const w = clamp(o.w + dx, 24, page.width - o.x)
      onChange({ w, h, fontSize: Math.round((h / LINE_FACTOR) * 2) / 2 })
    } else {
      onChange({ w: clamp(o.w + dx, 24, page.width - o.x), h: clamp(o.h + dy, 14, page.height - o.y) })
    }
  }

  const end = () => {
    drag.current = null
  }

  const kindLabel = FIELD_KIND_META[f.kind].label
  return (
    <RecipientField
      field={f}
      scale={scale}
      colorIndex={colorIndex}
      initials={initials}
      cycled={cycled}
      selected={selected}
      className="qsc-bfield"
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      aria-label={`${kindLabel} for ${recipientName}${f.required ? ', required' : ''}`}
      data-field-key={f.key}
      onFocus={onSelect}
      onPointerDown={start('move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {selected && (
        <>
          <button
            type="button"
            className="field-delete qsc-bfield-delete"
            aria-label={`Remove ${kindLabel.toLowerCase()} field`}
            tabIndex={-1}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onDelete}
          >
            <X size={12} strokeWidth={2.5} aria-hidden />
          </button>
          <span
            className="field-resize qsc-bfield-resize"
            title="Drag to resize"
            onPointerDown={start('resize')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        </>
      )}
    </RecipientField>
  )
}
