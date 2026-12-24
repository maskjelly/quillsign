import type { ComponentProps } from 'react'
import { ChevronsUpDown } from 'lucide-react'
import { cx } from './cx'
import { FormField, type FieldMessageProps } from './FormField'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends FieldMessageProps, Omit<ComponentProps<'select'>, 'size'> {
  options?: SelectOption[]
  size?: 'sm' | 'md'
  fieldClassName?: string
}

/** Native select, styled, with chevron (DESIGN.md §4.2). */
export function Select({ label, hint, error, hideLabel, options, id, className, fieldClassName, size = 'md', children, ...rest }: SelectProps) {
  return (
    <FormField id={id} label={label} hint={hint} error={error} hideLabel={hideLabel} className={fieldClassName}>
      {({ id: inputId, describedBy, invalid }) => (
        <div className={cx('qs-select', `qs-select--${size}`, className)}>
          <select {...rest} id={inputId} aria-invalid={invalid || undefined} aria-describedby={describedBy}>
            {options?.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
            {children}
          </select>
          <ChevronsUpDown size={16} aria-hidden className="qs-select__chevron" />
        </div>
      )}
    </FormField>
  )
}
