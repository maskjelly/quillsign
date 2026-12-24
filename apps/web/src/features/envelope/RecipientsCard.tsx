import type { Envelope, Recipient, RecipientReminderState, SmsRecipientSetting } from '@quillsign/core'
import { AppWindow, Bell, BellRing, Lock, MessageSquare, Pencil } from 'lucide-react'
import { Button, Card, formatDateTime, plural, ProgressMeter, RecipientAvatar, RecipientStatusChip, signerProgress, Tooltip } from '../../ui'
import { canCorrect, canRemind, isEmbedded } from './eligibility'
import { shortDate } from './kit'

function statusDate(r: Recipient): string | null {
  if (r.signedAt) return r.signedAt
  if (r.declinedAt) return r.declinedAt
  if (r.viewedAt) return r.viewedAt
  if (r.invitedAt) return r.invitedAt
  return null
}

/** "Next reminder 27 Dec" / "2 automatic reminders sent" for a waiting signer (task #111). */
function ReminderLine({ state }: { state: RecipientReminderState | undefined }) {
  if (!state || (state.nextReminderAt == null && state.automaticSent === 0)) return null
  const sent = state.automaticSent > 0 ? `${plural(state.automaticSent, 'automatic reminder')} sent` : null
  return (
    <span className="qsd-reminder">
      <BellRing size={13} aria-hidden />
      {state.nextReminderAt ? (
        <span>
          Next reminder <time dateTime={state.nextReminderAt} title={formatDateTime(state.nextReminderAt)}>{shortDate(state.nextReminderAt)}</time>
          {sent && ` · ${sent}`}
        </span>
      ) : (
        <span>{sent}</span>
      )}
    </span>
  )
}

/** "Text code to +1 ••••••0123" (+ Locked after too many wrong codes) for a signer who must enter a texted code (task #127). */
function SmsLine({ setting }: { setting: SmsRecipientSetting }) {
  return (
    <span className="qsd-reminder qsd-sms">
      <MessageSquare size={13} aria-hidden />
      <span>
        Text code to <span className="qsd-phone">{setting.phoneMasked}</span>
      </span>
      {setting.locked && (
        <span className="qsd-tag is-warning" title="Too many wrong codes. Change the number (or save it again) to unlock.">
          <Lock size={11} aria-hidden />
          Locked
        </span>
      )}
    </span>
  )
}

/** Recipients in routing order with status, progress and per-row actions (DESIGN.md §5.10, §1.4.6). */
export function RecipientsCard({
  envelope,
  reminders,
  sms,
  onRemind,
  onCorrect,
}: {
  envelope: Envelope
  /** Per-signer automatic reminder state (sent envelopes). */
  reminders?: RecipientReminderState[]
  /** Signers who must enter a texted code (ee). */
  sms?: SmsRecipientSetting[]
  onRemind: (r: Recipient) => void
  onCorrect: (r: Recipient) => void
}) {
  const ordered = [...envelope.recipients].sort((a, b) => (a.role === b.role ? a.routingOrder - b.routingOrder : a.role === 'signer' ? -1 : 1))
  const sequential = new Set(envelope.recipients.filter((r) => r.role === 'signer').map((r) => r.routingOrder)).size > 1
  const draft = envelope.status === 'draft'
  const fieldCount = (id: string) => envelope.fields.filter((f) => f.recipientId === id).length
  const progress = signerProgress(envelope.recipients)
  const reminderFor = (id: string) => reminders?.find((s) => s.recipientId === id)
  const smsFor = (id: string) => sms?.find((s) => s.recipientId === id)
  return (
    <Card
      title="Recipients"
      description={sequential ? 'Signing in order' : envelope.recipients.length > 1 ? 'Signing in any order' : undefined}
      className="qsd-recipients"
      actions={!draft && progress.total > 0 ? <ProgressMeter {...progress} /> : undefined}
    >
      {ordered.length === 0 && <p className="qsx-hint">No recipients yet.</p>}
      <ol className={ordered.some((r) => canRemind(envelope, r) || canCorrect(envelope, r)) ? 'qsd-people has-actions' : 'qsd-people'}>
        {ordered.map((r) => {
          const remindable = canRemind(envelope, r)
          const correctable = canCorrect(envelope, r)
          const when = statusDate(r)
          const embedded = isEmbedded(r)
          const waiting = envelope.status === 'sent' && r.role === 'signer' && (r.status === 'sent' || r.status === 'viewed')
          const text = r.role === 'signer' && r.status !== 'signed' && r.status !== 'declined' ? smsFor(r.id) : undefined
          return (
            <li key={r.id} className="qsd-person">
              <span className="qsd-order" aria-hidden>
                {sequential && r.role === 'signer' ? r.routingOrder : ''}
              </span>
              {r.role === 'signer' ? (
                <RecipientAvatar name={r.name} email={r.email} colorIndex={r.colorIndex} size={32} decorative />
              ) : (
                <RecipientAvatar variant="cc" name={r.name} email={r.email} colorIndex={null} size={32} decorative />
              )}
              <div className="qsd-person-text">
                <span className="qsd-person-name">
                  <strong>{r.name}</strong>
                  {r.hasAccessCode && (
                    <Tooltip content="Access code required">
                      <Lock size={13} aria-label="Access code required" className="qsd-lock" />
                    </Tooltip>
                  )}
                  {embedded && (
                    <span className="qsd-tag" title="Signs inside your app (embedded). Never emailed a signing link.">
                      <AppWindow size={12} aria-hidden />
                      Embedded
                    </span>
                  )}
                </span>
                <span className="qsd-person-sub">
                  {r.email}
                  {r.role === 'signer' ? ` · ${plural(fieldCount(r.id), 'field')}` : ''}
                </span>
                {r.status === 'declined' && r.declineReason && <span className="qsd-decline">“{r.declineReason}”</span>}
                {text && <SmsLine setting={text} />}
                {waiting && !embedded && <ReminderLine state={reminderFor(r.id)} />}
              </div>
              <div className="qsd-person-status">
                {draft && r.role === 'signer' ? (
                  <span className="qsd-not-sent">Not sent yet</span>
                ) : (
                  <RecipientStatusChip status={r.status} role={r.role} />
                )}
                {when && r.role === 'signer' && !draft && (
                  <time className="qsd-when" dateTime={when} title={formatDateTime(when)}>
                    {shortDate(when)}
                  </time>
                )}
              </div>
              {(remindable || correctable) && (
                <div className="qsd-person-actions">
                  {remindable && (
                    <Button size="sm" leadingIcon={<Bell size={14} aria-hidden />} onClick={() => onRemind(r)} aria-label={`Remind ${r.name}`}>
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
