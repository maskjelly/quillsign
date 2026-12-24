import { useEffect, useState, type RefObject } from 'react'

const MAX_PAGE_PX = 900

/** Fit-width scale for the document well: pages as wide as the well allows, at most 900px (DESIGN.md §5.8.3). */
export function useFitScale(ref: RefObject<HTMLElement | null>, maxPageWidth: number) {
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [ref])

  const pad = width < 760 ? 0 : 48
  return width && maxPageWidth ? Math.max(0.3, Math.min(MAX_PAGE_PX, width - pad) / maxPageWidth) : 0
}
