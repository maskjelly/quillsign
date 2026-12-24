import { Mail } from 'lucide-react'
import { Button, LinkButton, Modal } from '../../../ui'

interface Props {
  open: boolean
  sender: { name: string; email: string }
  title: string
  onClose: () => void
}

/** "Request a paper copy": the sender's contact details (consent requirement, PRODUCT.md §6.4). */
export function PaperCopyDialog({ open, sender, title, onClose }: Props) {
  const mailto = `mailto:${sender.email}?subject=${encodeURIComponent(`Paper copy of "${title}"`)}`
  return (
    <Modal
      open={open}
      title="Request a paper copy"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <LinkButton variant="primary" href={mailto} leadingIcon={<Mail size={16} aria-hidden />}>
            Email {sender.name}
          </LinkButton>
        </>
      }
    >
      <div className="qs-sg-prose">
        <p>
          You can ask <strong>{sender.name}</strong> to send you this document on paper instead. Quillsign doesn't
          charge for this. Contact them at{' '}
          <a href={mailto} className="qs-sg-link">
            {sender.email}
          </a>
          .
        </p>
        <p className="qs-sg-muted">Your link stays open, so you can still sign online if you change your mind.</p>
      </div>
    </Modal>
  )
}
