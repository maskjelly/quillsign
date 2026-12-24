import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cx } from './cx'

export interface SegmentOption<V extends string> {
  value: V
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
}

export interface SegmentedControlProps<V extends string> {
  value: V
  onChange: (value: V) => void
  options: SegmentOption<V>[]
  /** Accessible group label. */
  label: string
  size?: 'sm' | 'md'
  className?: string
  disabled?: boolean
}

/** Radio-group semantics, arrow keys move selection (DESIGN.md §4.2; MVP .tabs look). */
export function SegmentedControl<V extends string>({ value, onChange, options, label, size = 'md', className, disabled }: SegmentedControlProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const enabled = options.filter((o) => !o.disabled)

  const onKey = (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta || enabled.length === 0) return
    e.preventDefault()
    const i = enabled.findIndex((o) => o.value === value)
    const next = enabled[(i + delta + enabled.length) % enabled.length]!
    onChange(next.value)
    refs.current[options.indexOf(next)]?.focus()
  }

  return (
    <div role="radiogroup" aria-label={label} className={cx('qs-segmented', `qs-segmented--${size}`, className)} onKeyDown={onKey}>
      {options.map((o, i) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled || o.disabled}
            className={cx('qs-segmented__item', on && 'is-on')}
            onClick={() => onChange(o.value)}
          >
            {o.icon}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
