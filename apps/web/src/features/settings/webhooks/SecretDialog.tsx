import { Button, Modal, Notice } from '../../../ui'
import { CopyField } from '../devkit'

/** Reveal-once signing secret after create and after rolling the secret. */
export function SecretDialog({ secret, rotated, onClose }: { secret: string | null; rotated?: boolean; onClose: () => void }) {
  return (
    <Modal
      open={!!secret}
      onClose={onClose}
      size="md"
      title={rotated ? 'Your new signing secret' : 'Endpoint added: save its signing secret'}
      footer={
        <Button variant="primary" onClick={onClose}>
          I’ve saved it
        </Button>
      }
    >
      {secret && (
        <div className="qs-stack">
          <Notice tone="warning" title="You won’t see this secret again">
            Store it with the code that receives the webhooks. You’ll need it to check the <code className="qs-set-mono">Quillsign-Signature</code> header.
            {rotated ? ' The old secret stopped working just now.' : ''}
          </Notice>
          <CopyField label="Signing secret" value={secret} what="signing secret" tone="callout" />
        </div>
      )}
    </Modal>
  )
}
