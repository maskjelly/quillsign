import { Button, Modal } from '../../../ui'

interface Props {
  open: boolean
  sender: { name: string; email: string }
  onClose: () => void
}

/** Short, plain help for signers: how it works and who to ask. */
export function HelpDialog({ open, sender, onClose }: Props) {
  return (
    <Modal
      open={open}
      title="Help with signing"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Got it
        </Button>
      }
    >
      <div className="qs-sg-prose">
        <ol>
          <li>
            Press <strong>Start</strong>. We take you to each place that needs you, one at a time.
          </li>
          <li>Tap a signature box to adopt your signature: draw it, type it, or upload a photo.</li>
          <li>
            Fill in the remaining boxes, then press <strong>Finish signing</strong>.
          </li>
        </ol>
        <p className="qs-sg-muted">
          Nothing is saved until you finish, and you don't need an account. Questions about the document itself? Contact{' '}
          {sender.name} at{' '}
          <a className="qs-sg-link" href={`mailto:${sender.email}`}>
            {sender.email}
          </a>
          .
        </p>
      </div>
    </Modal>
  )
}
