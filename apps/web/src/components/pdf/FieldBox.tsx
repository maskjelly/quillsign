import { Copy, GripVertical, PenLine, Trash2 } from 'lucide-react'
import { useRef } from 'react'
import type { Field, PageSize } from './types'
import { LINE_FACTOR, TEXT_FONT, TEXT_PAD, textFieldWidth } from '../../lib/text'

interface Props {
  field: Field
  page: PageSize
  scale: number
  selected: boolean
  autoFocus: boolean
  onSelect: () => void
  onChange: (patch: Partial<Field>) => void
  onDelete: () => void
  /** Floating toolbar actions (Quick Sign). Omitted actions are not shown. */
  onDuplicate?: () => void
  onEdit?: () => void
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const LABELS = { signature: 'Signature', initials: 'Initials', text: 'Text', date: 'Date', check: 'Checkmark' } as const

export function FieldBox({ field: f, page, scale, selected, autoFocus, onSelect, onChange, onDelete, onDuplicate, onEdit }: Props) {
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; f: Field } | null>(null)
  const isText = f.kind === 'text' || f.kind === 'date'
  const inputRef = useRef<HTMLInputElement>(null)
  // Editing a text field means typing in it; other kinds hand off to the page (e.g. redo the mark).
  const edit = onEdit && (isText ? () => inputRef.current?.focus() : onEdit)

  const start = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode, sx: e.clientX, sy: e.clientY, f }
    onSelect()
  }

  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.sx) / scale
    const dy = (e.clientY - d.sy) / scale
    const o = d.f
    if (d.mode === 'move') {
      onChange({ x: clamp(o.x + dx, 0, page.width - o.w), y: clamp(o.y + dy, 0, page.height - o.h) })
    } else if (isText) {
      // Resizing a text field changes its font size; width follows the text.
      const h = clamp(o.h + dy, 10, 120)
      const size = h / LINE_FACTOR
      onChange({ h, fontSize: size, w: textFieldWidth(o.text ?? '', size) })
    } else {
      const aspect = o.w / o.h
      const w = clamp(o.w + Math.max(dx, dy * aspect), 12, page.width - o.x)
      onChange({ w, h: w / aspect })
    }
  }

  const end = () => {
    drag.current = null
  }

  // Keyboard (DESIGN.md §5.7): arrows nudge by 1pt (Shift: 10pt). Delete is handled by the page.
  const nudge = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    const step = e.shiftKey ? 10 : 1
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const d = moves[e.key]
    if (!d) return
    e.preventDefault()
    onChange({ x: clamp(f.x + d[0], 0, page.width - f.w), y: clamp(f.y + d[1], 0, page.height - f.h) })
  }

  const style: React.CSSProperties = {
    left: f.x * scale,
    top: f.y * scale,
    width: f.w * scale,
    height: f.h * scale,
  }

  return (
    <div
      className={`field field-${f.kind}${selected ? ' selected' : ''}`}
      style={style}
      tabIndex={isText ? undefined : 0}
      role={isText ? undefined : 'group'}
      aria-label={isText ? undefined : `${LABELS[f.kind]} on page ${f.page + 1}. Arrow keys move it, Delete removes it.`}
      onFocus={isText ? undefined : onSelect}
      onKeyDown={nudge}
      onPointerDown={isText ? (e) => (e.stopPropagation(), onSelect()) : start('move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {isText ? (
        <input
          ref={inputRef}
          className="field-input"
          value={f.text ?? ''}
          autoFocus={autoFocus}
          placeholder="Type here"
          aria-label={f.kind === 'date' ? 'Date' : 'Text'}
          spellCheck={false}
          style={{
            fontSize: (f.fontSize ?? 12) * scale,
            lineHeight: `${f.h * scale}px`,
            paddingLeft: TEXT_PAD * scale,
            fontFamily: TEXT_FONT,
          }}
          onFocus={onSelect}
          onChange={(e) => {
            const text = e.target.value
            onChange({ text, w: Math.min(textFieldWidth(text, f.fontSize ?? 12), page.width - f.x) })
          }}
        />
      ) : f.kind === 'check' ? (
        <svg viewBox="0 0 96 96" className="check-mark" aria-label="Checkmark">
          {/* Pen ink, same as the stamped checkmark in the exported PDF (not a UI colour). */}
          <path d="M17 52 L39 73 L81 23" fill="none" stroke="#111" strokeWidth="12.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <img src={f.image} alt={f.kind} draggable={false} />
      )}

      {selected && (
        <>
          {isText && (
            <button
              className="field-grip"
              title="Drag to move"
              aria-label="Move field"
              onPointerDown={start('move')}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
            >
              <GripVertical size={14} strokeWidth={2} aria-hidden />
            </button>
          )}
          <div className="field-toolbar" role="toolbar" aria-label="Field actions" onPointerDown={(e) => e.stopPropagation()}>
            {onDuplicate && (
              <button type="button" title="Duplicate" aria-label="Duplicate field" onClick={onDuplicate}>
                <Copy size={15} strokeWidth={1.5} aria-hidden />
              </button>
            )}
            {edit && (
              <button type="button" title="Edit" aria-label="Edit field" onClick={edit}>
                <PenLine size={15} strokeWidth={1.5} aria-hidden />
              </button>
            )}
            <button type="button" className="field-delete" title="Remove" aria-label="Remove field" onClick={onDelete}>
              <Trash2 size={15} strokeWidth={1.5} aria-hidden />
            </button>
          </div>
          <span className="field-handle is-tl" aria-hidden />
          <span className="field-handle is-tr" aria-hidden />
          <span className="field-handle is-bl" aria-hidden />
          <span
            className="field-resize"
            title={isText ? 'Drag to change text size' : 'Drag to resize'}
            onPointerDown={start('resize')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        </>
      )}
    </div>
  )
}
