import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cx } from './cx'

export interface TabItem<V extends string> {
  value: V
  label: ReactNode
  /** Small count after the label. */
  count?: number | string
}

export interface TabsProps<V extends string> {
  items: TabItem<V>[]
  value: V
  onChange: (value: V) => void
  /** Accessible name of the tab list. */
  label: string
  /** underline = MVP .tabs (2px accent); pills = filter row (dashboard). */
  variant?: 'underline' | 'pills'
  /** id of the panel the tabs control. */
  controls?: string
  className?: string
}

/** Tab list with roving focus and arrow keys. The caller renders the panel. */
export function Tabs<V extends string>({ items, value, onChange, label, variant = 'underline', controls, className }: TabsProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKey = (e: KeyboardEvent) => {
    const i = items.findIndex((t) => t.value === value)
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % items.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + items.length) % items.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = items.length - 1
    if (next < 0) return
    e.preventDefault()
    onChange(items[next]!.value)
    refs.current[next]?.focus()
  }
  return (
    <div role="tablist" aria-label={label} className={cx('qs-tabs', `qs-tabs--${variant}`, className)} onKeyDown={onKey}>
      {items.map((t, i) => {
        const on = t.value === value
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={controls}
            tabIndex={on ? 0 : -1}
            className={cx('qs-tabs__tab', on && 'is-on')}
            onClick={() => onChange(t.value)}
          >
            {t.label}
            {t.count !== undefined && <span className="qs-tabs__count">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
