import { FileText, Lock, Mail, Send } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DocumentPreview } from '../../../components/pdf/DocumentPreview'
import { recipientInitials } from '../../../components/pdf/recipients'
import { documentFileUrl } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { Button, Card, Notice, RecipientAvatar, formatDate, plural } from '../../../ui'
import { isCycledColor, previewFields, type DraftState } from '../model'
import type { Problem, StepId } from '../validation'

/**
 * Step 4 — Review & send (DESIGN.md §5.6): summary cards (documents, recipients in routing order,
 * message as the email will read, expiry), a thumbnail strip with field overlays, blocking problems
 * with Fix links. Review is the confirmation: no extra dialog.
 */
export function ReviewStep({
  draft,
  problems,
  sendError,
  quotaHit,
  sending,
  onSend,
  onFix,
}: {
  draft: DraftState
  problems: Problem[]
  sendError: string | null
  quotaHit: boolean
  sending: boolean
  onSend: () => void
  onFix: (step: StepId) => void
}) {
  const { session } = useSession()
  const blocking = problems.filter((p) => p.blocking)
  const warnings = problems.filter((p) => !p.blocking)
  const fields = useMemo(() => previewFields(draft), [draft])
  const preview = draft.recipients
    .filter((r) => r.role === 'signer')
    .map((r) => ({ id: r.id ?? r.key, colorIndex: r.colorIndex, initials: recipientInitials(r.name, r.email), cycled: isCycledColor(draft.recipients, r.key) }))
  const [now] = useState(() => Date.now())
  const expires = new Date(now + draft.meta.expiryDays * 86_400_000)
  const ordered = [...draft.recipients].sort((a, b) => a.routingOrder - b.routingOrder)
  const sequential = new Set(draft.recipients.filter((r) => r.role === 'signer').map((r) => r.routingOrder)).size > 1
  const people = draft.recipients.length
  const subject = draft.meta.subject.trim() || `Please sign: ${draft.meta.title.trim() || 'Untitled envelope'}`

  return (
    <div className="qsc-review">
      <div className="qsc-review-main">
        <div className="qsc-step-head">
          <h1>Review and send</h1>
          <p>Check everything once. Recipients get an email with a link to sign as soon as you send.</p>
        </div>

        {blocking.length > 0 && (
          <Notice tone="error" title={blocking.length === 1 ? 'One thing to fix before sending' : `${blocking.length} things to fix before sending`}>
            <ul className="qsc-problems">
              {blocking.map((p) => (
                <li key={p.message}>
                  {p.message}{' '}
                  {p.step !== 'review' && (
                    <Button variant="link" size="sm" onClick={() => onFix(p.step)}>
                      Fix
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Notice>
        )}
        {warnings.map((w) => (
          <Notice key={w.message} tone="warning">
            {w.message}
          </Notice>
        ))}
        {quotaHit && (
          <Notice tone="warning" title="You’ve reached this month’s envelope limit">
            This envelope stays saved as a draft. You can send it when your allowance resets, or upgrade your plan in{' '}
            <Link to="/settings/plan">Settings</Link>.
          </Notice>
        )}
        {sendError && !quotaHit && <Notice tone="error">{sendError}</Notice>}

        <Card
          className="qsc-summary"
          title="Documents"
          actions={
            <Button variant="link" size="sm" onClick={() => onFix('documents')}>
              Edit
            </Button>
          }
        >
          <ul className="qsc-summary-list">
            {draft.documents.map((d) => (
              <li key={d.id}>
                <FileText size={16} aria-hidden />
                <span className="qsc-summary-name">{d.filename}</span>
                <span className="qsx-hint">{plural(d.pageCount, 'page')}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card
          className="qsc-summary"
          title="Recipients"
          actions={
            <Button variant="link" size="sm" onClick={() => onFix('recipients')}>
              Edit
            </Button>
          }
        >
          <ol className="qsc-summary-people">
            {ordered.map((r) => {
              const count = draft.fields.filter((f) => f.recipientKey === r.key).length
              return (
                <li key={r.key}>
                  {sequential && <span className="qsc-order-num">{r.role === 'signer' ? r.routingOrder : '–'}</span>}
                  {r.role === 'signer' ? (
                    <RecipientAvatar name={r.name} email={r.email} colorIndex={r.colorIndex} size={32} decorative dashed={isCycledColor(draft.recipients, r.key)} />
                  ) : (
                    <span className="qsc-cc-avatar" aria-hidden>
                      <Mail size={15} />
                    </span>
                  )}
                  <span className="qsc-person">
                    <strong>{r.name || 'No name yet'}</strong>
                    <span>{r.email || 'No email yet'}</span>
                  </span>
                  <span className="qsc-person-meta">
                    {r.role === 'signer' ? `Signer · ${plural(count, 'field')}` : 'Gets a copy'}
                    {(r.hasAccessCode || (typeof r.accessCode === 'string' && r.accessCode.length >= 4)) && r.accessCode !== null && (
                      <Lock size={14} aria-label="Access code required" />
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
          <p className="qsc-routing-note">
            {sequential ? 'They sign one step at a time, in this order.' : 'Everyone can sign at the same time.'}
          </p>
        </Card>

        <Card
          className="qsc-summary"
          title="Email"
          actions={
            <Button variant="link" size="sm" onClick={() => onFix('recipients')}>
              Edit
            </Button>
          }
        >
          <div className="qsc-email-preview">
            <p className="qsc-email-subject">{subject}</p>
            <p className="qsc-email-from">From {session?.user.name ?? 'you'} via Quillsign</p>
            {draft.meta.message.trim() ? <p className="qsc-email-message">{draft.meta.message}</p> : <p className="qsx-hint">No personal message.</p>}
            <p className="qsc-expires">
              Expires on <strong>{formatDate(expires)}</strong> if not everyone has signed.
            </p>
          </div>
        </Card>

        <div className="qsc-send-row">
          <Button variant="primary" size="lg" loading={sending} disabled={blocking.length > 0 || quotaHit} leadingIcon={<Send size={16} aria-hidden />} onClick={onSend}>
            Send envelope
          </Button>
          <span className="qsx-hint">{people > 0 ? `Goes to ${plural(people, 'person', 'people')}.` : ''}</span>
        </div>
      </div>

      <aside className="qsc-review-preview" aria-label="Document preview">
        <h2 className="qsx-overline">Preview</h2>
        <DocumentPreview
          documents={draft.documents}
          fields={fields}
          recipients={preview}
          fileUrl={(docId) => documentFileUrl(draft.envelopeId, docId)}
          width={240}
        />
      </aside>
    </div>
  )
}
