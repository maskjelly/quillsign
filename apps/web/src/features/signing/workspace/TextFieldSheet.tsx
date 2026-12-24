import type { SignerField } from '@quillsign/core'
import { useState, type FormEvent } from 'react'
import { Button, Modal, TextField } from '../../../ui'
import { fieldName, isAutoFilled, isRequiredStep } from '../model'

interface Props {
  field: SignerField
  initial: string
  hasNext: boolean
  onSave: (value: string) => void
  onNext: (value: string) => void
  onClose: () => void
}

/** Phones: type a field's value in a sheet with a large 16px input (no iOS zoom), DESIGN.md §5.8.3m. */
export function TextFieldSheet({ field, initial, hasNext, onSave, onNext, onClose }: Props) {
  const [value, setValue] = useState(initial)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (hasNext) onNext(value)
    else onSave(value)
  }
  const hint = isAutoFilled(field) ? 'Filled in from your invitation. You can change it.' : isRequiredStep(field) ? 'Required' : 'Optional'
  return (
    <Modal
      open
      title={fieldName(field)}
      onClose={onClose}
      footer={
        <>
          <Button variant={hasNext ? 'secondary' : 'primary'} size="lg" onClick={() => onSave(value)}>
            Done
          </Button>
          {hasNext && (
            <Button variant="primary" size="lg" onClick={() => onNext(value)}>
              Next
            </Button>
          )}
        </>
      }
    >
      <form onSubmit={submit}>
        <TextField
          label={fieldName(field)}
          hideLabel
          size="lg"
          hint={hint}
          value={value}
          maxLength={1000}
          autoComplete={field.kind === 'name' ? 'name' : 'off'}
          enterKeyHint={hasNext ? 'next' : 'done'}
          onChange={(e) => setValue(e.target.value)}
          autoFocus
        />
      </form>
    </Modal>
  )
}
