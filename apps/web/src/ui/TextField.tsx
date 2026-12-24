import { useState, type ComponentProps, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { cx } from './cx'
import { FormField, type FieldMessageProps } from './FormField'

export interface TextFieldProps extends FieldMessageProps, Omit<ComponentProps<'input'>, 'size'> {
  leadingIcon?: ReactNode
  /** Trailing slot inside the control (clear, copy, unit). */
  trailing?: ReactNode
  /** For type="password": adds a show/hide toggle. */
  revealable?: boolean
  /** md = 36px; lg = 44px (mobile signer, 16px text). */
  size?: 'md' | 'lg'
  labelAside?: ReactNode
  fieldClassName?: string
}

/** DESIGN.md §4.2 TextField (MVP .name-input). */
export function TextField({
  label, hint, error, hideLabel, labelAside, leadingIcon, trailing, revealable, size = 'md', id, className, fieldClassName,
  type = 'text', ...input
}: TextFieldProps) {
  const [revealed, setRevealed] = useState(false)
  const effectiveType = revealable && type === 'password' && revealed ? 'text' : type
  return (
    <FormField id={id} label={label} hint={hint} error={error} hideLabel={hideLabel} labelAside={labelAside} className={fieldClassName}>
      {({ id: inputId, describedBy, invalid }) => (
        <div className={cx('qs-input', `qs-input--${size}`, !!leadingIcon && 'has-leading', className)}>
          {leadingIcon && <span className="qs-input__icon" aria-hidden>{leadingIcon}</span>}
          <input
            {...input}
            id={inputId}
            type={effectiveType}
            aria-invalid={invalid || undefined}
            aria-describedby={cx(describedBy, input['aria-describedby']) || undefined}
          />
          {revealable && type === 'password' && (
            <button
              type="button"
              className="qs-input__action"
              aria-label={revealed ? 'Hide password' : 'Show password'}
              aria-pressed={revealed}
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            </button>
          )}
          {trailing}
        </div>
      )}
    </FormField>
  )
}
