import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from '../../lib/pdf'

/**
 * Lazily render one pdf.js page into a canvas: only once the page is near the viewport, re-rendered
 * on zoom, with the finished bitmap swapped in at once (no blank flash). Same behaviour as the MVP
 * PageView, extracted so the builder, envelope preview and signer pages share it.
 */
export function usePdfPageCanvas(pdf: PDFDocumentProxy, index: number, scale: number, eager = false) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(eager)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    if (visible) return
    const el = wrapRef.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => entry?.isIntersecting && setVisible(true), { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])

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
      const target = canvasRef.current
      if (cancelled || !target) return
      target.width = canvas.width
      target.height = canvas.height
      target.getContext('2d')?.drawImage(canvas, 0, 0)
      setRendered(true)
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, index, scale, visible])

  return { canvasRef, wrapRef, rendered }
}
