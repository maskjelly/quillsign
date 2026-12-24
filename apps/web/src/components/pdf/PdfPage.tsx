import type { HTMLAttributes, ReactNode } from 'react'
import type { PDFDocumentProxy } from '../../lib/pdf'
import type { PageSize } from './types'
import { usePdfPageCanvas } from './usePdfPageCanvas'
import './fields.css'

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  pdf: PDFDocumentProxy
  index: number
  size: PageSize
  scale: number
  /** Overlay drawn on the white page (fields). Rendered inside .qs-on-page. */
  children?: ReactNode
  /** Caption under the page; omit for none. */
  label?: ReactNode
  /** Render right away instead of when scrolled near (small thumbnails). */
  eager?: boolean
  placing?: boolean
  /** Re-render sharper while pinch-zoomed (signer on phones). See usePdfPageCanvas. Off by default. */
  pinchZoom?: boolean
}

/**
 * A generic PDF page surface: lazily rendered canvas + an absolutely positioned overlay for fields.
 * Field coordinates are display-space points (docs/ARCHITECTURE.md §6.1): multiply by `scale`.
 * Visuals (DESIGN.md §4.7): white page, radius 2, --qs-shadow-page, caption tabular label below.
 */
export function PdfPage({ pdf, index, size, scale, children, label, eager, placing, pinchZoom, className, style, ...rest }: Props) {
  const { canvasRef, wrapRef, rendered } = usePdfPageCanvas(pdf, index, scale, { eager, pinchZoom })
  return (
    <div className="page-block qs-pdf-page-block">
      <div
        ref={wrapRef}
        {...rest}
        className={`page qs-on-page${placing ? ' placing' : ''}${rendered ? '' : ' loading'}${className ? ` ${className}` : ''}`}
        style={{ width: size.width * scale, height: size.height * scale, ...style }}
      >
        <canvas ref={canvasRef} className="page-canvas" aria-hidden />
        {children}
      </div>
      {label != null && <div className="page-label">{label}</div>}
    </div>
  )
}
