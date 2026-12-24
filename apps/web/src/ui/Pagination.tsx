import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './Button'

export interface PaginationProps {
  onPrevious: () => void
  onNext: () => void
  hasPrevious: boolean
  hasNext: boolean
  /** e.g. "1–25 of 140" or "26–50". */
  rangeLabel?: string
}

/** Previous / Next with range text; no numbered pages in v1 (DESIGN.md §4.6). */
export function Pagination({ onPrevious, onNext, hasPrevious, hasNext, rangeLabel }: PaginationProps) {
  if (!hasPrevious && !hasNext) return rangeLabel ? <p className="qs-pagination__range qs-pagination--solo">{rangeLabel}</p> : null
  return (
    <nav className="qs-pagination" aria-label="Pagination">
      {rangeLabel && <span className="qs-pagination__range">{rangeLabel}</span>}
      <Button size="sm" variant="secondary" onClick={onPrevious} disabled={!hasPrevious} leadingIcon={<ChevronLeft size={16} aria-hidden />}>
        Previous
      </Button>
      <Button size="sm" variant="secondary" onClick={onNext} disabled={!hasNext} trailingIcon={<ChevronRight size={16} aria-hidden />}>
        Next
      </Button>
    </nav>
  )
}
