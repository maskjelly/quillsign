import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'

export interface RadioProps extends Omit<ComponentProps<'input'>, 'type'> {
  label: ReactNode
  description?: ReactNode
  touch?: boolean
}

export function Radio({ label, description, touch, className, ...rest }: RadioProps) {
  return (
    <label className={cx('qs-check', touch && 'qs-check--touch', rest.disabled && 'is-disabled', className)}>
      <input type="radio" {...rest} />
      <span className="qs-check__text">
        <span className="qs-check__label">{label}</span>
        {description && <span className="qs-check__desc">{description}</span>}
      </span>
    </label>
  )
}
