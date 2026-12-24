import type { VerifyResult } from '@quillsign/core'
import { formatDateTime, HashText, Notice } from '../../ui'

const STATUS_TEXT: Record<string, string> = {
  draft: 'not sent yet',
  sent: 'still waiting for signatures',
  completed: 'completed',
  declined: 'declined by a signer',
  voided: 'voided by the sender',
  expired: 'expired before everyone signed',
}

/** Result of a verification: what matched (or that nothing did), plus the fingerprint that was checked. */
export function VerifyOutcome({ name, sha256, result }: { name: string; sha256: string; result: VerifyResult }) {
  return (
    <div className="qs-verify-outcome">
      <Verdict result={result} />
      <dl className="qs-verify-facts">
        <div>
          <dt>File checked</dt>
          <dd className="qs-verify-file">{name}</dd>
        </div>
        <div>
          <dt>SHA-256 fingerprint</dt>
          <dd>
            <HashText value={sha256} head={12} tail={12} what="fingerprint" />
          </dd>
        </div>
        {result.match !== 'none' && (
          <>
            <div>
              <dt>Envelope</dt>
              <dd>
                <span className="qs-verify-title">{result.title}</span>
                <HashText value={result.envelopeId} head={10} tail={6} what="envelope ID" />
              </dd>
            </div>
            {result.completedAt && (
              <div>
                <dt>Completed</dt>
                <dd>
                  {formatDateTime(result.completedAt)}
                  <span className="qs-verify-utc">{result.completedAt}</span>
                </dd>
              </div>
            )}
          </>
        )}
      </dl>
    </div>
  )
}

function Verdict({ result }: { result: VerifyResult }) {
  if (result.match === 'none')
    return (
      <Notice tone="warning" title="We have no record of this exact file.">
        It may have been changed after signing, even slightly, or it wasn’t completed with this Quillsign service. If you
        expected a match, ask the sender for the copy from their completion email.
      </Notice>
    )
  const when = result.completedAt ? `, completed ${formatDateTime(result.completedAt)}` : ''
  if (result.match === 'completed')
    return (
      <Notice tone="success" title="This document is authentic and unchanged.">
        It matches the completed PDF of “{result.title}”{when}. Its certificate and audit trail are part of the file.
      </Notice>
    )
  if (result.match === 'certificate')
    return (
      <Notice tone="success" title="This certificate is authentic and unchanged.">
        It matches the certificate of completion issued for “{result.title}”{when}.
      </Notice>
    )
  // An original as uploaded by the sender, before anyone signed.
  return (
    <Notice tone="info" title="This is an original, unsigned document.">
      It matches a document sent for signature in “{result.title}”, which is {STATUS_TEXT[result.status] ?? result.status}.
      {result.status === 'completed' && ' The signed copy has its own fingerprint: check that file to confirm the signatures.'}
    </Notice>
  )
}
