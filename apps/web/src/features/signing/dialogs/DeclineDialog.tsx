import { ConfirmDialog } from '../../../ui'
import { firstName } from '../model'

interface Props {
  open: boolean
  senderName: string
  onCancel: () => void
  /** Throws to show the error inside the dialog. */
  onDecline: (reason: string) => Promise<void>
}

/** "Decline to sign?" with the required reason (DESIGN.md §5.8.6). */
export function DeclineDialog({ open, senderName, onCancel, onDecline }: Props) {
  return (
    <ConfirmDialog
      open={open}
      title="Decline to sign?"
      body={
        <>
          <strong>{senderName}</strong> will be told you declined. The document will be cancelled for everyone.
        </>
      }
      reason={{ label: `Reason (shared with ${firstName(senderName)})`, required: true, maxLength: 500 }}
      confirmLabel="Decline"
      cancelLabel="Keep reviewing"
      tone="danger"
      onConfirm={onDecline}
      onCancel={onCancel}
    />
  )
}
