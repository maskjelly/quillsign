import type { Envelope, ReminderSchedule } from '@quillsign/core'
import { Button, Card, formatDateTime, plural, Skeleton } from '../../../ui'
import { describeReminders } from '../reminders/describe'
import { Facts, type Fact } from './Facts'

const when = (iso: string | null | undefined) => (iso ? <span className="qsd-tabular">{formatDateTime(iso)}</span> : null)

/** Right-rail Details (DESIGN.md §1.4.6): the envelope's key facts as label/value pairs. */
export function DetailsCard({
  envelope: env,
  reminders,
  remindersLoading,
  onEditReminders,
}: {
  envelope: Envelope
  reminders: ReminderSchedule | undefined
  remindersLoading: boolean
  onEditReminders?: () => void
}) {
  const signers = env.recipients.filter((r) => r.role === 'signer')
  const copies = env.recipients.length - signers.length
  const sequential = new Set(signers.map((r) => r.routingOrder)).size > 1
  const items: (Fact | null)[] = [
    { label: 'Sender', value: env.sender.name, hint: env.sender.email },
    { label: 'Created', value: when(env.createdAt) },
    env.sentAt ? { label: 'Sent', value: when(env.sentAt) } : null,
    env.status === 'sent' && env.expiresAt ? { label: 'Expires', value: when(env.expiresAt) } : null,
    env.completedAt ? { label: 'Completed', value: when(env.completedAt) } : null,
    env.declinedAt ? { label: 'Declined', value: when(env.declinedAt) } : null,
    env.voidedAt ? { label: 'Voided', value: when(env.voidedAt), hint: env.voidReason ? `“${env.voidReason}”` : undefined } : null,
    env.expiredAt ? { label: 'Expired', value: when(env.expiredAt) } : null,
    signers.length
      ? {
          label: 'Recipients',
          value: [plural(signers.length, 'signer'), copies ? `${copies} ${copies === 1 ? 'gets' : 'get'} a copy` : null].filter(Boolean).join(', '),
          hint: signers.length > 1 ? (sequential ? 'Signing in order' : 'Signing in any order') : undefined,
        }
      : null,
  ]
  if (env.status === 'sent') {
    items.push({
      label: (
        <span className="qsd-fact-row">
          <span>Automatic reminders</span>
          {reminders && onEditReminders && (
            <Button variant="link" size="sm" onClick={onEditReminders} aria-label={reminders.settings.enabled ? 'Change automatic reminders' : 'Turn on automatic reminders'}>
              {reminders.settings.enabled ? 'Change' : 'Turn on'}
            </Button>
          )}
        </span>
      ),
      value: reminders ? (
        describeReminders(reminders.settings)
      ) : remindersLoading ? (
        <Skeleton width={160} />
      ) : (
        'Not available'
      ),
    })
  }
  return (
    <Card title="Details" className="qsd-rail-card">
      <Facts items={items} />
    </Card>
  )
}
