import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { PDFDocumentProxy } from '../../lib/pdf'

export interface PdfPageCanvasOptions {
  /** Render right away instead of when scrolled near (small thumbnails, first pages). */
  eager?: boolean
  /**
   * Re-render sharper while the page is pinch-zoomed (visualViewport.scale, phones and trackpads). Debounced,
   * capped at 3× zoom and a per-page pixel budget; only pages on screen are upgraded, and they drop back to the
   * normal resolution when they scroll away, so memory stays bounded. Off by default.
   */
  pinchZoom?: boolean
}

/** Device pixel ratio used at normal zoom (MVP behaviour: at most 2). */
const baseRatio = () => Math.min(window.devicePixelRatio || 1, 2)
const MAX_PINCH_ZOOM = 3
/** Backing-store pixels per page canvas while zoomed (~48 MB RGBA; iOS refuses canvases above ~16.7M px). */
const MAX_CANVAS_PIXELS = 12_000_000

/**
 * Lazily render one pdf.js page into a canvas: only once the page is near the viewport, re-rendered
 * on zoom, with the finished bitmap swapped in at once (no blank flash). Same behaviour as the MVP
 * PageView, extracted so Quick Sign, the builder, envelope preview and signer pages share it.
 *
 * The 4th argument is the options object, or (older call sites) the `eager` flag.
 */
export function usePdfPageCanvas(pdf: PDFDocumentProxy, index: number, scale: number, options: boolean | PdfPageCanvasOptions = false) {
  const { eager = false, pinchZoom = false } = typeof options === 'boolean' ? { eager: options } : options
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(eager)
  const [onScreen, setOnScreen] = useState(false)
  const [rendered, setRendered] = useState(false)
  const zoom = usePinchZoom(pinchZoom)
  // Only pages on screen get the zoomed resolution; others render (or fall back) at the normal one.
  const effectiveZoom = pinchZoom && onScreen ? zoom : 1

  useEffect(() => {
    if (visible) return
    const el = wrapRef.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => entry?.isIntersecting && setVisible(true), { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])

  useEffect(() => {
    if (!pinchZoom) return
    const el = wrapRef.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => setOnScreen(!!entry?.isIntersecting), { rootMargin: '200px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [pinchZoom])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let task: { cancel: () => void; promise: Promise<void> } | null = null
    ;(async () => {
      const page = await pdf.getPage(index + 1)
      if (cancelled) return
      const css = page.getViewport({ scale })
      const vp = page.getViewport({ scale: scale * pixelRatio(css.width, css.height, effectiveZoom) })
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
      // Release the scratch canvas's backing store right away (matters on iOS).
      canvas.width = canvas.height = 0
      setRendered(true)
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, index, scale, visible, effectiveZoom])

  return { canvasRef, wrapRef, rendered }
}

/** Canvas pixels per CSS pixel for a page of the given CSS size at a pinch-zoom factor. */
function pixelRatio(cssWidth: number, cssHeight: number, zoom: number): number {
  const base = baseRatio()
  if (zoom <= 1) return base
  const budget = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, cssWidth * cssHeight))
  return Math.max(base, Math.min(base * zoom, budget))
}

// ---- visualViewport.scale as a shared, debounced, quantized store (one listener for all pages) ----

let pinchZoomValue = 1
let pinchTimer: number | undefined
const pinchSubscribers = new Set<() => void>()

function readPinchZoom(): number {
  const s = window.visualViewport?.scale ?? 1
  // Half steps up to the cap: small wobbles while panning don't trigger re-renders.
  return Math.max(1, Math.round(Math.min(s, MAX_PINCH_ZOOM) * 2) / 2)
}

function onViewportResize() {
  window.clearTimeout(pinchTimer)
  // Wait until the gesture settles; re-rendering mid-pinch would stutter.
  pinchTimer = window.setTimeout(() => {
    const next = readPinchZoom()
    if (next === pinchZoomValue) return
    pinchZoomValue = next
    pinchSubscribers.forEach((notify) => notify())
  }, 250)
}

function subscribePinchZoom(notify: () => void) {
  const vv = window.visualViewport
  if (!vv) return () => {}
  if (pinchSubscribers.size === 0) {
    pinchZoomValue = readPinchZoom()
    vv.addEventListener('resize', onViewportResize)
  }
  pinchSubscribers.add(notify)
  return () => {
    pinchSubscribers.delete(notify)
    if (pinchSubscribers.size === 0) {
      vv.removeEventListener('resize', onViewportResize)
      window.clearTimeout(pinchTimer)
    }
  }
}

const noSubscribe = () => () => {}

function usePinchZoom(enabled: boolean): number {
  return useSyncExternalStore(
    enabled ? subscribePinchZoom : noSubscribe,
    () => (enabled ? pinchZoomValue : 1),
    () => 1,
  )
}
