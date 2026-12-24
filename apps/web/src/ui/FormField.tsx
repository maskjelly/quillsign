import { useId, type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { cx } from './cx'

export interface FieldMessageProps {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  /** Visually hide the label but keep it for assistive tech. */
  hideLabel?: boolean
}

interface FormFieldProps extends FieldMessageProps {
  id?: string
  className?: string
  /** Optional element shown at the right of the label row (e.g. "Forgot password?"). */
  labelAside?: ReactNode
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode
}

/** Label above, hint below, error below with icon; wires aria-describedby (DESIGN.md §4.2). */
export function FormField({ id: given, label, hint, error, hideLabel, labelAside, className, children }: FormFieldProps) {
  const auto = useId()
  const id = given ?? auto
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined
  return (
    <div className={cx('qs-field', !!error && 'is-invalid', className)}>
      {(label || labelAside) && (
        <div className={cx('qs-field__label-row', hideLabel && 'qs-visually-hidden')}>
          {label && (
            <label htmlFor={id} className="qs-field__label">
              {label}
            </label>
          )}
          {labelAside}
        </div>
      )}
      {children({ id, describedBy, invalid: !!error })}
      {error && (
        <p id={errorId} className="qs-field__error">
          <CircleAlert size={14} aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {hint && (
        <p id={hintId} className="qs-field__hint">
          {hint}
        </p>
      )}
    </div>
  )
}
