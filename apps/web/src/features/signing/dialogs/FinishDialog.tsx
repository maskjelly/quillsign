import { ConfirmDialog } from '../../../ui'

interface Props {
  open: boolean
  title: string
  onCancel: () => void
  onConfirm: () => void
}

/** "Finish signing?" confirmation (DESIGN.md §5.8.5). Submitting happens behind the busy overlay. */
export function FinishDialog({ open, title, onCancel, onConfirm }: Props) {
  return (
    <ConfirmDialog
      open={open}
      title="Finish signing?"
      body={
        <>
          You are about to sign <strong>{title}</strong>. This can't be undone.
        </>
      }
      confirmLabel="Sign document"
      cancelLabel="Go back"
      tone="primary"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
