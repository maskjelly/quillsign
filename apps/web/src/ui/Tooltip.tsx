import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface TooltipProps {
  content: ReactNode
  children: ReactNode
  /** Default top; flips to bottom when there is no room. */
  placement?: 'top' | 'bottom' | 'right'
  /** Disable without unmounting the trigger. */
  disabled?: boolean
}

const DELAY = 400

/**
 * Dark tooltip on hover/focus after 400ms (DESIGN.md §4.5). Supplemental only: triggers keep their own
 * accessible name. Rendered in a portal with fixed positioning so overflow containers never clip it.
 */
export function Tooltip({ content, children, placement = 'top', disabled }: TooltipProps) {
  const anchor = useRef<HTMLSpanElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [pos, setPos] = useState<{ top: number; left: number; side: 'top' | 'bottom' | 'right' } | null>(null)
  const id = useId()

  const hide = useCallback(() => {
    window.clearTimeout(timer.current)
    setPos(null)
  }, [])

  const show = () => {
    if (disabled) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r) return
      if (placement === 'right') setPos({ top: r.top + r.height / 2, left: r.right + 8, side: 'right' })
      else if (placement === 'bottom' || r.top < 44) setPos({ top: r.bottom + 6, left: r.left + r.width / 2, side: 'bottom' })
      else setPos({ top: r.top - 6, left: r.left + r.width / 2, side: 'top' })
    }, DELAY)
  }

  useEffect(() => {
    if (!pos) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide()
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', hide, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', hide, true)
    }
  }, [pos, hide])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <span
      ref={anchor}
      className="qs-tooltip-anchor"
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onPointerDown={hide}
    >
      {children}
      {pos &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className={`qs-tooltip qs-tooltip--${pos.side}`}
            style={{ top: pos.top, left: pos.left }}
          >
            {content}
          </span>,
          document.body,
        )}
    </span>
  )
}
