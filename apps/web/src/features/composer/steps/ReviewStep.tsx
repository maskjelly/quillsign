import type { ReminderSettings } from '@quillsign/core'
import { FileText, Mail } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DocumentPreview } from '../../../components/pdf/DocumentPreview'
import { recipientInitials } from '../../../components/pdf/recipients'
import { documentPreviewUrl } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { Button, Card, Checkbox, formatDate, Notice, plural, RecipientAvatar } from '../../../ui'
import { Badge } from '../Badge'
import { isCycledColor, previewFields, type DraftState } from '../model'
import type { SmsController } from '../recipients/useSms'
import { describeReminders } from '../settings/useReminders'
import type { Problem, StepId } from '../validation'
import { StepHead } from './StepHead'

/**
 * Step 4 — Review & send (DESIGN.md §5.6): summary sections (documents, recipients in routing order
 * with their options, the email as it will read, settings) beside a sticky thumbnail strip with field
 * overlays. Blocking problems list "Fix" links; warnings need an acknowledgement. The Send button is
 * the footer's primary action.
 */
export function ReviewStep({
  draft,
  problems,
  sendError,
  quotaHit,
  reminders,
  sms,
  acknowledged,
  onAcknowledge,
  onFix,
}: {
  draft: DraftState
  problems: Problem[]
  sendError: string | null
  quotaHit: boolean
  reminders: ReminderSettings | null
  sms: SmsController
  acknowledged: boolean
  onAcknowledge: (on: boolean) => void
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
  const steps = new Set(draft.recipients.filter((r) => r.role === 'signer').map((r) => r.routingOrder)).size
  const subject = draft.meta.subject.trim() || `Please sign: ${draft.meta.title.trim() || 'Untitled envelope'}`
  const edit = (s: StepId) => (
    <Button variant="link" size="sm" onClick={() => onFix(s)}>
      Edit
    </Button>
  )

  return (
    <div className="qsc-review">
      <div className="qsc-review-main">
        <StepHead index={3} title="Review and send" lede="Check everything once. Recipients get their email as soon as you send." />

        {blocking.length > 0 && (
          <Notice tone="error" title={blocking.length === 1 ? 'One thing to fix before sending' : `${blocking.length} things to fix before sending`}>
            <ul className="qsc-problems">
              {blocking.map((p) => (
                <li key={p.message}>
                  <span>{p.message}</span>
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
        {warnings.length > 0 && (
          <Notice tone="warning" title="Worth a second look">
            <ul className="qsc-problems">
              {warnings.map((w) => (
                <li key={w.message}>{w.message}</li>
              ))}
            </ul>
            <Checkbox className="qsc-ack" label="I’ve checked this, send it anyway" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked)} />
          </Notice>
        )}
        {quotaHit && (
          <Notice tone="warning" title="You’ve reached this month’s envelope limit">
            This envelope stays saved as a draft. You can send it when your allowance resets, or upgrade your plan in{' '}
            <Link to="/settings/plan">Settings</Link>.
          </Notice>
        )}
        {sendError && !quotaHit && <Notice tone="error">{sendError}</Notice>}

        <Card className="qsc-section" title="Documents" description={plural(draft.documents.reduce((n, d) => n + d.pageCount, 0), 'page')} actions={edit('documents')}>
          <ul className="qsc-review-rows">
            {draft.documents.map((d) => {
              const count = draft.fields.filter((f) => f.documentId === d.id).length
              return (
                <li key={d.id}>
                  <span className="qsc-icon-well" aria-hidden>
                    <FileText size={16} />
                  </span>
                  <span className="qsc-row-text">
                    <strong className="qsc-ellipsis" title={d.filename}>
                      {d.filename}
                    </strong>
                    <span>
                      {plural(d.pageCount, 'page')} · {plural(count, 'field')}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </Card>

        <Card
          className="qsc-section"
          title="Recipients"
          description={steps > 1 ? `They sign in order, in ${steps} steps.` : 'Everyone can sign at the same time.'}
          actions={edit('recipients')}
        >
          <ol className="qsc-review-rows">
            {ordered.map((r) => {
              const count = draft.fields.filter((f) => f.recipientKey === r.key).length
              const code = (r.hasAccessCode || (typeof r.accessCode === 'string' && r.accessCode.length >= 4)) && r.accessCode !== null
              const text = r.role === 'signer' ? sms.settingFor(r.id) : null
              return (
                <li key={r.key}>
                  {steps > 1 && <span className="qsc-order-num">{r.role === 'signer' ? r.routingOrder : '–'}</span>}
                  {r.role === 'signer' ? (
                    <RecipientAvatar name={r.name} email={r.email} colorIndex={r.colorIndex} size={32} decorative dashed={isCycledColor(draft.recipients, r.key)} />
                  ) : (
                    <span className="qsc-cc-avatar" aria-hidden>
                      <Mail size={15} />
                    </span>
                  )}
                  <span className="qsc-row-text">
                    <strong>{r.name || 'No name yet'}</strong>
                    <span className="qsc-ellipsis">{r.email || 'No email yet'}</span>
                  </span>
                  <span className="qsc-row-meta">
                    {code && <Badge>Access code</Badge>}
                    {text && <Badge>Text code {text.phoneMasked}</Badge>}
                    {r.role === 'signer' && r.delivery === 'embedded' && <Badge tone="accent">Signs in your app</Badge>}
                    <span className="qsc-muted">{r.role === 'signer' ? plural(count, 'field') : 'Gets a copy'}</span>
                  </span>
                </li>
              )
            })}
          </ol>
        </Card>

        <Card className="qsc-section" title="Email" actions={edit('recipients')}>
          <div className="qsc-email-preview">
            <p className="qsc-email-subject">{subject}</p>
            <p className="qsc-email-from">From {session?.user.name ?? 'you'} via Quillsign</p>
            {draft.meta.message.trim() ? <p className="qsc-email-message">{draft.meta.message}</p> : <p className="qsc-muted">No personal message.</p>}
          </div>
        </Card>

        <Card className="qsc-section" title="Settings" actions={edit('recipients')}>
          <dl className="qsc-kv">
            <div>
              <dt>Expires</dt>
              <dd>{formatDate(expires)} if not everyone has signed</dd>
            </div>
            <div>
              <dt>Automatic reminders</dt>
              <dd>{reminders ? describeReminders(reminders) : '…'}</dd>
            </div>
          </dl>
        </Card>
      </div>

      <aside className="qsc-review-preview" aria-label="Document preview">
        <h2 className="qsc-summary-label">Preview</h2>
        <DocumentPreview
          documents={draft.documents}
          fields={fields}
          recipients={preview}
          fileUrl={(docId) => documentPreviewUrl(draft.envelopeId, docId)}
          width={240}
        />
      </aside>
    </div>
  )
}
