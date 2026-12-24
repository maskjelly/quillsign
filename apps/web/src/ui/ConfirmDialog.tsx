import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './Button'
import { Modal } from './Modal'
import { Notice } from './Notice'
import { Textarea } from './Textarea'

export interface ConfirmDialogProps {
  open: boolean
  /** States the action: "Void this envelope?" */
  title: ReactNode
  /** One sentence of consequence: "Signers can no longer open it. This can't be undone." */
  body?: ReactNode
  /** Repeats the verb: "Void envelope". */
  confirmLabel: string
  cancelLabel?: string
  tone?: 'danger' | 'primary'
  /** May return a promise; the dialog shows a loading button and any thrown error. */
  onConfirm: (reason: string) => unknown
  onCancel: () => void
  /** Optional reason field (void, decline). */
  reason?: { label: string; placeholder?: string; required?: boolean; hint?: ReactNode; maxLength?: number }
  children?: ReactNode
}

/** DESIGN.md §4.5 ConfirmDialog. */
export function ConfirmDialog({
  open, title, body, confirmLabel, cancelLabel = 'Cancel', tone = 'danger', onConfirm, onCancel, reason, children,
}: ConfirmDialogProps) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const reasonRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (open) {
      setText('')
      setError(null)
      setBusy(false)
      setTouched(false)
      // Modal opens the <dialog> in a layout effect and parks focus on the dialog itself; passive effects
      // run after that, so the reason field can take focus here (React's autoFocus fires too early).
      reasonRef.current?.focus()
    }
  }, [open])

  const missing = !!reason?.required && text.trim() === ''

  const confirm = async () => {
    setTouched(true)
    if (missing) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm(text.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onCancel}
      busy={busy}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={() => void confirm()} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        className="qs-stack"
        onSubmit={(e) => {
          e.preventDefault()
          void confirm()
        }}
      >
        {error && <Notice tone="error">{error}</Notice>}
        {body && <p className="qs-confirm__body">{body}</p>}
        {children}
        {reason && (
          <Textarea
            label={reason.label}
            placeholder={reason.placeholder}
            hint={reason.hint}
            maxLength={reason.maxLength ?? 500}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            error={touched && missing ? 'Add a short reason.' : undefined}
            required={reason.required}
            ref={reasonRef}
          />
        )}
      </form>
    </Modal>
  )
}
