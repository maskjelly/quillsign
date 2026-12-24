import type { SignerView } from '@quillsign/core'
import { CONSENT_AGREE_LABEL, renderDisclosure } from '@quillsign/core/consent'
import { useId, useState } from 'react'
import { Button, Checkbox, Notice } from '../../../ui'
import { DisclosureText } from '../components/DisclosureText'
import { IntroCard } from './IntroCard'

interface Props {
  view: SignerView
  /** Records consent with the disclosure version (POST /api/sign/:token/consent). */
  onConsent: (disclosureVersion: string) => Promise<unknown>
  onDecline: () => void
  onPaperCopy: () => void
  onReadFull: () => void
}

/**
 * Consent to use electronic records and signatures (task #14, decision product:consent, PRODUCT.md §6.4,
 * DESIGN.md §5.8.2). Fields stay locked until the signer ticks the box and continues; decline and paper copy are
 * always available.
 */
export function ConsentStep({ view, onConsent, onDecline, onPaperCopy, onReadFull }: Props) {
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleId = useId()
  const { disclosure, sender } = view
  // The server already fills the sender in; filling again is a no-op and covers the raw template.
  const body = renderDisclosure(disclosure, { senderName: sender.name, senderEmail: sender.email })

  const submit = async () => {
    if (!agreed) return
    setBusy(true)
    setError(null)
    try {
      await onConsent(disclosure.version)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
      setBusy(false)
    }
  }

  return (
    <div className="qs-sg-card">
      <IntroCard view={view} />
      <section className="qs-sg-step qs-sg-consent" aria-labelledby={titleId}>
        <h2 id={titleId} className="qs-sg-heading">
          {disclosure.title}
        </h2>
        <div className="qs-sg-consent-box qs-sg-prose" tabIndex={0} role="region" aria-labelledby={titleId}>
          <DisclosureText markdown={body} />
        </div>
        <button type="button" className="qs-sg-textlink qs-sg-consent-full" onClick={onReadFull}>
          Read the full disclosure
        </button>
        <div className={`qs-sg-consent-check${agreed ? ' is-checked' : ''}`}>
          <Checkbox label={CONSENT_AGREE_LABEL} checked={agreed} touch onChange={(e) => setAgreed(e.target.checked)} />
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" size="lg" block disabled={!agreed} loading={busy} onClick={() => void submit()}>
          Continue
        </Button>
        <div className="qs-sg-consent-alt">
          <button type="button" className="qs-sg-textlink" onClick={onDecline}>
            Decline to sign
          </button>
          <span aria-hidden>·</span>
          <button type="button" className="qs-sg-textlink" onClick={onPaperCopy}>
            Request a paper copy
          </button>
        </div>
      </section>
    </div>
  )
}
