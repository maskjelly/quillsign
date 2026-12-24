import { Button, CodeBlock, Modal, Notice } from '../community'
import { CopyField } from '../shared'

const SNIPPET = `import { createHmac, timingSafeEqual } from 'node:crypto'

// header: Quillsign-Signature value, body: the raw request body
export function isFromQuillsign(header, body, secret) {
  const p = Object.fromEntries(header.split(',').map((kv) => kv.split('=')))
  if (Math.abs(Date.now() / 1000 - Number(p.t)) > 300) return false
  const want = createHmac('sha256', secret).update(\`\${p.t}.\${body}\`).digest()
  const got = Buffer.from(p.v1 ?? '', 'hex')
  return got.length === want.length && timingSafeEqual(got, want)
}`

/** Shows an HTTPS destination's signing secret once, after create or rotate. */
export function SecretDialog({ name, secret, rotated, onClose }: { name: string; secret: string; rotated: boolean; onClose: () => void }) {
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={rotated ? 'New signing secret' : 'Destination added'}
      description={`Copy the signing secret for ${name} now. You won’t be able to see it again.`}
      footer={
        <Button variant="primary" onClick={onClose}>
          I’ve saved the secret
        </Button>
      }
    >
      <div className="qse-fields">
        <CopyField label="Signing secret" value={secret} what="signing secret" />
        {rotated && (
          <Notice tone="warning" title="The old secret stopped working">
            Update your collector before the next delivery, or batches will fail signature checks.
          </Notice>
        )}
        <p className="qse-help">
          Every batch carries a <code>Quillsign-Signature: t=&lt;unix time&gt;,v1=&lt;hex&gt;</code> header, where v1 is HMAC-SHA256 of{' '}
          <code>t + "." + body</code> with this secret. Verify it before you trust the payload:
        </p>
        <CodeBlock title="Verify a batch (Node.js)" language="js" code={SNIPPET} tone="inverse" />
      </div>
    </Modal>
  )
}
