import { useId, type ReactNode } from 'react'
import { cx } from './cx'

export interface SwitchProps {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
  className?: string
}

/** Settings boolean (DESIGN.md §4.2). role="switch" button with a visible label. */
export function Switch({ checked, onCheckedChange, label, description, disabled, className }: SwitchProps) {
  const id = useId()
  return (
    <div className={cx('qs-switch-row', disabled && 'is-disabled', className)}>
      <span className="qs-check__text">
        <label className="qs-check__label" htmlFor={id}>
          {label}
        </label>
        {description && <span className="qs-check__desc" id={`${id}-desc`}>{description}</span>}
      </span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? `${id}-desc` : undefined}
        disabled={disabled}
        className="qs-switch"
        onClick={() => onCheckedChange(!checked)}
      >
        <span className="qs-switch__thumb" />
      </button>
    </div>
  )
}
