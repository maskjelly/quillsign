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
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export function FieldBox({ field: f, page, scale, selected, autoFocus, onSelect, onChange, onDelete }: Props) {
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; f: Field } | null>(null)
  const isText = f.kind === 'text' || f.kind === 'date'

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
      onPointerDown={isText ? (e) => (e.stopPropagation(), onSelect()) : start('move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {isText ? (
        <input
          className="field-input"
          value={f.text ?? ''}
          autoFocus={autoFocus}
          placeholder="Type here"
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
              ⠿
            </button>
          )}
          <button
            className="field-delete"
            title="Remove"
            aria-label="Remove field"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onDelete}
          >
            ✕
          </button>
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
