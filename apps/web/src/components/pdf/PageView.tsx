import type { PDFDocumentProxy } from '../../lib/pdf'
import type { Field, FieldKind, PageSize } from './types'
import { FieldBox } from './FieldBox'
import { usePdfPageCanvas } from './usePdfPageCanvas'
import './fields.css'

interface Props {
  pdf: PDFDocumentProxy
  index: number
  size: PageSize
  scale: number
  fields: Field[]
  tool: FieldKind | null
  selectedId: string | null
  focusId: string | null
  onPlace: (page: number, x: number, y: number) => void
  onSelect: (id: string | null) => void
  onChange: (id: string, patch: Partial<Field>) => void
  onDelete: (id: string) => void
  onDuplicate?: (id: string) => void
  onEdit?: (field: Field) => void
}

export function PageView({ pdf, index, size, scale, fields, tool, selectedId, focusId, onPlace, onSelect, onChange, onDelete, onDuplicate, onEdit }: Props) {
  // Pages near the viewport render lazily (first two right away) so long documents stay fast.
  const { canvasRef, wrapRef, rendered } = usePdfPageCanvas(pdf, index, scale, { eager: index < 2 })

  return (
    <div className="page-block qs-pdf-page-block" data-page-index={index}>
      <div
        ref={wrapRef}
        className={`page qs-on-page${tool ? ' placing' : ''}${rendered ? '' : ' loading'}`}
        style={{ width: size.width * scale, height: size.height * scale }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const r = e.currentTarget.getBoundingClientRect()
          if (tool) {
            e.preventDefault()
            onPlace(index, (e.clientX - r.left) / scale, (e.clientY - r.top) / scale)
          } else onSelect(null)
        }}
      >
        <canvas ref={canvasRef} className="page-canvas" aria-hidden />
        {fields.map((f) => (
          <FieldBox
            key={f.id}
            field={f}
            page={size}
            scale={scale}
            selected={f.id === selectedId}
            autoFocus={f.id === focusId}
            onSelect={() => onSelect(f.id)}
            onChange={(patch) => onChange(f.id, patch)}
            onDelete={() => onDelete(f.id)}
            onDuplicate={onDuplicate && (() => onDuplicate(f.id))}
            onEdit={onEdit && f.kind !== 'check' ? () => onEdit(f) : undefined}
          />
        ))}
      </div>
      <div className="page-label">Page {index + 1}</div>
    </div>
  )
}
