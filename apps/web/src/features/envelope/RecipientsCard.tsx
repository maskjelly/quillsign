import type { Envelope, Recipient } from '@quillsign/core'
import { Bell, Lock, Mail, Pencil } from 'lucide-react'
import { Button, Card, plural, ProgressMeter, RecipientAvatar, RecipientStatusChip, signerProgress } from '../../ui'
import { canCorrect, canRemind } from './eligibility'
import { shortDate } from './kit'

function statusDate(r: Recipient): string | null {
  if (r.signedAt) return shortDate(r.signedAt)
  if (r.declinedAt) return shortDate(r.declinedAt)
  if (r.viewedAt) return shortDate(r.viewedAt)
  if (r.invitedAt) return shortDate(r.invitedAt)
  return null
}

/** Recipients in routing order with status and per-row actions (DESIGN.md §5.10). */
export function RecipientsCard({
  envelope,
  onRemind,
  onCorrect,
}: {
  envelope: Envelope
  onRemind: (r: Recipient) => void
  onCorrect: (r: Recipient) => void
}) {
  const ordered = [...envelope.recipients].sort((a, b) => (a.role === b.role ? a.routingOrder - b.routingOrder : a.role === 'signer' ? -1 : 1))
  const sequential = new Set(envelope.recipients.filter((r) => r.role === 'signer').map((r) => r.routingOrder)).size > 1
  const draft = envelope.status === 'draft'
  const fieldCount = (id: string) => envelope.fields.filter((f) => f.recipientId === id).length
  const progress = signerProgress(envelope.recipients)
  return (
    <Card title="Recipients" className="qsd-recipients" actions={!draft && progress.total > 0 ? <ProgressMeter {...progress} /> : undefined}>
      {ordered.length === 0 && <p className="qsx-hint">No recipients yet.</p>}
      <ol className="qsd-people">
        {ordered.map((r) => {
          const remindable = canRemind(envelope, r)
          const correctable = canCorrect(envelope, r)
          const when = statusDate(r)
          return (
            <li key={r.id} className="qsd-person">
              <span className="qsd-order" aria-hidden>
                {sequential && r.role === 'signer' ? r.routingOrder : ''}
              </span>
              {r.role === 'signer' ? (
                <RecipientAvatar name={r.name} email={r.email} colorIndex={r.colorIndex} size={32} decorative />
              ) : (
                <span className="qsd-cc-avatar" aria-hidden>
                  <Mail size={15} />
                </span>
              )}
              <div className="qsd-person-text">
                <strong>
                  {r.name}
                  {r.hasAccessCode && <Lock size={13} aria-label="Access code required" className="qsd-lock" />}
                </strong>
                <span>{r.email}</span>
                {r.status === 'declined' && r.declineReason && <span className="qsd-decline">“{r.declineReason}”</span>}
              </div>
              <div className="qsd-person-status">
                {r.role === 'signer' && <span className="qsd-role">Signer · {plural(fieldCount(r.id), 'field')}</span>}
                <span className="qsd-chip-line">
                  {draft && r.role === 'signer' ? (
                    <span className="qsd-not-sent">Not sent yet</span>
                  ) : (
                    <RecipientStatusChip status={r.status} role={r.role} />
                  )}
                  {when && r.role === 'signer' && !draft && <span className="qsd-when">{when}</span>}
                </span>
              </div>
              {(remindable || correctable) && (
                <div className="qsd-person-actions">
                  {remindable && (
                    <Button size="sm" leadingIcon={<Bell size={14} aria-hidden />} onClick={() => onRemind(r)}>
                      Remind
                    </Button>
                  )}
                  {correctable && (
                    <Button size="sm" variant="subtle" leadingIcon={<Pencil size={14} aria-hidden />} onClick={() => onCorrect(r)} aria-label={`Correct ${r.name}’s details`}>
                      Correct
                    </Button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </Card>
  )
}
