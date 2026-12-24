import type { ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { cx } from './cx'
import { Menu } from './Menu'

export interface FilterOption<V extends string> {
  value: V
  label: string
}

export interface FilterChipProps<V extends string> {
  /** Filter name: "Status", "Sender", "Date". */
  label: string
  options: FilterOption<V>[]
  /** null = not set (dashed "+ Status" chip). */
  value: V | null
  onChange: (value: V | null) => void
  /** Optional 14px icon shown when set. */
  icon?: ReactNode
  className?: string
}

/**
 * List filter chip (DESIGN.md §1.4 #8): dashed outline "+ Status" until set, then a solid chip
 * "Status | Completed" with a clear button. Opens a single-choice menu.
 */
export function FilterChip<V extends string>({ label, options, value, onChange, icon, className }: FilterChipProps<V>) {
  const current = options.find((o) => o.value === value)
  const set = !!current
  return (
    <span className={cx('qs-filter', set && 'is-set', className)}>
      <Menu
        label={set ? `${label}: ${current.label}. Change filter` : `Filter by ${label.toLowerCase()}`}
        align="start"
        unstyledTrigger
        triggerClassName="qs-filter__trigger"
        trigger={
          set ? (
            <>
              {icon && <span className="qs-filter__icon" aria-hidden>{icon}</span>}
              <span className="qs-filter__label">{label}</span>
              <span className="qs-filter__sep" aria-hidden />
              <span className="qs-filter__value">{current.label}</span>
            </>
          ) : (
            <>
              <Plus aria-hidden className="qs-filter__plus" />
              <span className="qs-filter__label">{label}</span>
            </>
          )
        }
        items={options.map((o) => ({ label: o.label, checked: o.value === value, onSelect: () => onChange(o.value) }))}
      />
      {set && (
        <button type="button" className="qs-filter__clear" aria-label={`Clear ${label.toLowerCase()} filter`} onClick={() => onChange(null)}>
          <X aria-hidden />
        </button>
      )}
    </span>
  )
}
