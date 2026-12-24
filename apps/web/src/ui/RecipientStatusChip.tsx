import type { RecipientRole, RecipientStatus } from '@quillsign/core'
import { CircleCheck, CircleX, Clock, Eye, Mail, Send, type LucideIcon } from 'lucide-react'
import { cx } from './cx'

const CHIP: Record<RecipientStatus | 'cc', { label: string; Icon: LucideIcon; tokens: string }> = {
  pending: { label: 'Waiting their turn', Icon: Clock, tokens: 'voided' },
  sent: { label: 'Sent', Icon: Send, tokens: 'sent' },
  viewed: { label: 'Viewed', Icon: Eye, tokens: 'sent' },
  signed: { label: 'Signed', Icon: CircleCheck, tokens: 'completed' },
  declined: { label: 'Declined', Icon: CircleX, tokens: 'declined' },
  cc: { label: 'Gets a copy', Icon: Mail, tokens: 'draft' },
}

export function recipientStatusLabel(status: RecipientStatus, role: RecipientRole): string {
  return CHIP[role === 'cc' ? 'cc' : status].label
}

/** Recipient status chip, 20px (DESIGN.md §3.2). cc recipients always read "Gets a copy". */
export function RecipientStatusChip({ status, role, className }: { status: RecipientStatus; role: RecipientRole; className?: string }) {
  const { label, Icon, tokens } = CHIP[role === 'cc' ? 'cc' : status]
  return (
    <span className={cx('qs-badge', 'qs-badge--chip', `qs-status--${tokens}`, className)}>
      <Icon size={12} strokeWidth={2} aria-hidden />
      {label}
    </span>
  )
}
