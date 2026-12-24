import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'

export interface CheckboxProps extends Omit<ComponentProps<'input'>, 'type'> {
  label: ReactNode
  description?: ReactNode
  /** 44px tap row (signer mobile). */
  touch?: boolean
}

/** Native checkbox, accent ink, clickable label (MVP .check). */
export function Checkbox({ label, description, touch, className, ...rest }: CheckboxProps) {
  return (
    <label className={cx('qs-check', touch && 'qs-check--touch', rest.disabled && 'is-disabled', className)}>
      <input type="checkbox" {...rest} />
      <span className="qs-check__text">
        <span className="qs-check__label">{label}</span>
        {description && <span className="qs-check__desc">{description}</span>}
      </span>
    </label>
  )
}
