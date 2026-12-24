import type { Disclosure } from '@quillsign/core'
import { renderDisclosure } from '@quillsign/core/consent'
import { Button, HashText, KeyValueList, Modal } from '../../../ui'
import { DisclosureText } from '../components/DisclosureText'

interface Props {
  open: boolean
  disclosure: Disclosure
  sender: { name: string; email: string }
  onClose: () => void
}

/** The full, versioned e-sign disclosure ("Read the full disclosure", footer link, Other actions). */
export function DisclosureDialog({ open, disclosure, sender, onClose }: Props) {
  // The server already fills the sender in; filling again is a no-op and covers the raw template.
  const body = renderDisclosure(disclosure, { senderName: sender.name, senderEmail: sender.email })
  return (
    <Modal
      open={open}
      title={disclosure.title}
      size="md"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="qs-sg-prose">
        <DisclosureText markdown={body} />
      </div>
      <div className="qs-sg-disclosure-meta">
        <KeyValueList
          items={[
            { label: 'Version', value: <span className="qs-sg-mono">{disclosure.version}</span> },
            { label: 'Fingerprint (SHA-256)', value: <HashText value={disclosure.sha256} /> },
          ]}
        />
      </div>
    </Modal>
  )
}
