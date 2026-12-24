import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from '../../lib/pdf'
import type { Field, FieldKind, PageSize } from './types'
import { FieldBox } from './FieldBox'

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
}

export function PageView({ pdf, index, size, scale, fields, tool, selectedId, focusId, onPlace, onSelect, onChange, onDelete }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(index < 2)
  const [rendered, setRendered] = useState(false)

  // Only render pages near the viewport so long documents stay fast.
  useEffect(() => {
    const el = wrapRef.current!
    const io = new IntersectionObserver(([entry]) => entry?.isIntersecting && setVisible(true), { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let task: { cancel: () => void; promise: Promise<void> } | null = null
    ;(async () => {
      const page = await pdf.getPage(index + 1)
      if (cancelled) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const vp = page.getViewport({ scale: scale * dpr })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(vp.width)
      canvas.height = Math.ceil(vp.height)
      task = page.render({ canvas, viewport: vp })
      try {
        await task.promise
      } catch {
        return // cancelled by a newer render
      }
      if (cancelled || !canvasRef.current) return
      // Swap in the finished bitmap at once to avoid flashing blank while zooming.
      const target = canvasRef.current
      target.width = canvas.width
      target.height = canvas.height
      target.getContext('2d')!.drawImage(canvas, 0, 0)
      setRendered(true)
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, index, scale, visible])

  return (
    <div className="page-block">
      <div
        ref={wrapRef}
        className={`page${tool ? ' placing' : ''}${rendered ? '' : ' loading'}`}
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
        <canvas ref={canvasRef} className="page-canvas" />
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
          />
        ))}
      </div>
      <div className="page-label">
        Page {index + 1}
      </div>
    </div>
  )
}
