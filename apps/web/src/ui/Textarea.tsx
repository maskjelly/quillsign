import type { ComponentProps } from 'react'
import { cx } from './cx'
import { FormField, type FieldMessageProps } from './FormField'

export interface TextareaProps extends FieldMessageProps, ComponentProps<'textarea'> {
  fieldClassName?: string
}

export function Textarea({ label, hint, error, hideLabel, id, className, fieldClassName, rows = 4, ...rest }: TextareaProps) {
  return (
    <FormField id={id} label={label} hint={hint} error={error} hideLabel={hideLabel} className={fieldClassName}>
      {({ id: inputId, describedBy, invalid }) => (
        <textarea
          {...rest}
          id={inputId}
          rows={rows}
          className={cx('qs-textarea', className)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      )}
    </FormField>
  )
}
