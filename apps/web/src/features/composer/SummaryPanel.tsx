import type { ReminderSettings } from '@quillsign/core'
import { Circle, CircleCheck, FileText, Mail } from 'lucide-react'
import { useState } from 'react'
import { formatDate, plural, RecipientAvatar } from '../../ui'
import { isCompleteRecipient, isCycledColor, signersOf, type DraftState } from './model'

/**
 * Sticky summary rail of the builder (§1.4: "a sticky summary panel", like an order summary in a
 * checkout): what is in the envelope so far, the key settings, and a readiness checklist.
 */
export function SummaryPanel({ draft, reminders }: { draft: DraftState; reminders: ReminderSettings | null }) {
  const [now] = useState(() => Date.now())
  const signers = signersOf(draft.recipients)
  const ordered = [...draft.recipients].sort((a, b) => a.routingOrder - b.routingOrder)
  const steps = new Set(signers.map((r) => r.routingOrder)).size
  const pages = draft.documents.reduce((n, d) => n + d.pageCount, 0)
  const sigMissing = signers.filter((s) => !draft.fields.some((f) => f.recipientKey === s.key && f.kind === 'signature')).length
  const checks = [
    { label: 'Documents added', done: draft.documents.length > 0 },
    { label: 'Signers added', done: signers.length > 0 && draft.recipients.every(isCompleteRecipient) },
    { label: 'Signature field for every signer', done: signers.length > 0 && sigMissing === 0 },
  ]
  const left = checks.filter((c) => !c.done).length

  return (
    <aside className="qsc-summary-panel" aria-label="Envelope summary">
      <div className="qsc-summary-head">
        <h2>Summary</h2>
        <span className={left ? 'qsc-muted' : 'qsc-ready'}>{left ? `${left} to go` : 'Ready to send'}</span>
      </div>

      <section className="qsc-summary-block">
        <h3 className="qsc-summary-label">Documents</h3>
        {draft.documents.length ? (
          <ul className="qsc-summary-docs">
            {draft.documents.map((d) => (
              <li key={d.id}>
                <FileText size={14} aria-hidden />
                <span className="qsc-ellipsis" title={d.filename}>
                  {d.filename}
                </span>
                <span className="qsc-muted qs-tabular">{d.pageCount} p.</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="qsc-muted">None yet</p>
        )}
      </section>

      <section className="qsc-summary-block">
        <h3 className="qsc-summary-label">Recipients</h3>
        {ordered.length ? (
          <ul className="qsc-summary-people">
            {ordered.map((r, i) => (
              <li key={r.key}>
                {r.role === 'signer' ? (
                  <RecipientAvatar name={r.name} email={r.email} colorIndex={r.colorIndex} size={24} decorative dashed={isCycledColor(draft.recipients, r.key)} />
                ) : (
                  <span className="qsc-cc-avatar is-sm" aria-hidden>
                    <Mail size={12} />
                  </span>
                )}
                <span className="qsc-ellipsis">{r.name.trim() || r.email.trim() || `Recipient ${i + 1}`}</span>
                <span className="qsc-muted">{r.role === 'signer' ? (steps > 1 ? `Step ${r.routingOrder}` : 'Signs') : 'Copy'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="qsc-muted">None yet</p>
        )}
      </section>

      <dl className="qsc-summary-kv">
        <div>
          <dt>Pages</dt>
          <dd className="qs-tabular">{pages}</dd>
        </div>
        <div>
          <dt>Fields placed</dt>
          <dd className="qs-tabular">{draft.fields.length}</dd>
        </div>
        <div>
          <dt>Signing</dt>
          <dd>{steps > 1 ? `In order, ${steps} steps` : 'All at once'}</dd>
        </div>
        <div>
          <dt>Expires</dt>
          <dd>{formatDate(new Date(now + draft.meta.expiryDays * 86_400_000))}</dd>
        </div>
        <div>
          <dt>Reminders</dt>
          <dd>{!reminders ? '…' : !reminders.enabled ? 'Off' : reminders.repeatEveryDays ? `Every ${plural(reminders.repeatEveryDays, 'day')}` : 'Once'}</dd>
        </div>
      </dl>

      <ul className="qsc-readiness" aria-label="Before you can send">
        {checks.map((c) => (
          <li key={c.label} className={c.done ? 'is-done' : undefined}>
            {c.done ? <CircleCheck size={16} aria-hidden /> : <Circle size={16} aria-hidden />}
            <span>{c.label}</span>
            <span className="qs-visually-hidden">{c.done ? ': done' : ': not yet'}</span>
          </li>
        ))}
      </ul>
    </aside>
  )
}
