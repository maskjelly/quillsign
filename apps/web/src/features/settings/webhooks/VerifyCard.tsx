import { WEBHOOK_LIMITS, WEBHOOK_SIGNATURE_HEADER } from '@quillsign/core/api/webhooks'
import { CodeSample } from '../devkit'
import { SettingsCard } from '../kit'

const NODE = `import crypto from 'node:crypto'

// rawBody: the exact bytes we sent (before JSON.parse)
export function verifyQuillsign(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > ${WEBHOOK_LIMITS.signatureToleranceSec}) return false
  const expected = crypto.createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex')
  const given = Buffer.from(parts.v1 ?? '', 'hex')
  const want = Buffer.from(expected, 'hex')
  return given.length === want.length && crypto.timingSafeEqual(given, want)
}`

const PYTHON = `import hashlib, hmac, time

# raw_body: the exact bytes we sent (before json.loads)
def verify_quillsign(raw_body: bytes, header: str, secret: str) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    t = int(parts.get("t", "0"))
    if abs(time.time() - t) > ${WEBHOOK_LIMITS.signatureToleranceSec}:
        return False
    signed = f"{t}.".encode() + raw_body
    expected = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, parts.get("v1", ""))`

/** Signature verification help (decision backend:webhooks wire format). */
export function VerifyCard() {
  return (
    <SettingsCard
      layout="stacked"
      flush
      title="Verify signatures"
      description={
        <>
          Every request carries <code className="qs-set-mono">{WEBHOOK_SIGNATURE_HEADER}: t=…,v1=…</code>, where v1 is the hex HMAC-SHA256 of{' '}
          <code className="qs-set-mono">t.rawBody</code> with your signing secret. Reject timestamps more than 5 minutes old and ignore event ids you’ve
          already processed: deliveries are at-least-once.
        </>
      }
    >
      <CodeSample
        title="Receiver"
        tabs={[
          { id: 'node', label: 'Node.js', code: NODE },
          { id: 'python', label: 'Python', code: PYTHON },
        ]}
      />
    </SettingsCard>
  )
}
