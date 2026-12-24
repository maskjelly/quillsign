import { Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { cx } from './community'

export interface FilterChipProps {
  /** "Outcome", "Date". */
  label: string
  /** Summary of the current value ("Failure", "Last 7 days"); null = not set (dashed chip). */
  value: string | null
  onClear: () => void
  /** Popover content; `close` dismisses it. */
  children: (close: () => void) => ReactNode
  /** Popover width in px. */
  width?: number
}

/**
 * List filter chip (DESIGN.md §1.4 principle 8): dashed "+ Label" when unset, solid "Label: value ×" when set.
 * Opens a small popover with the filter's controls. Esc and outside clicks close it.
 */
export function FilterChip({ label, value, onClear, children, width = 280 }: FilterChipProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panelId = useId()
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        root.current?.querySelector<HTMLButtonElement>('.qse-chip__main')?.focus()
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const set = value !== null
  return (
    <div className="qse-chip-wrap" ref={root}>
      <span className={cx('qse-chip', set && 'is-set', open && 'is-open')}>
        {set ? (
          <button type="button" className="qse-chip__clear" aria-label={`Clear ${label} filter`} onClick={onClear}>
            <X size={12} aria-hidden />
          </button>
        ) : (
          <Plus size={12} aria-hidden className="qse-chip__plus" />
        )}
        <button type="button" className="qse-chip__main" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          {label}
          {set && (
            <>
              <span className="qse-chip__sep" aria-hidden />
              <span className="qse-chip__value">{value}</span>
            </>
          )}
        </button>
      </span>
      {open && (
        <div className="qse-popover" id={panelId} role="dialog" aria-label={`${label} filter`} style={{ width }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
