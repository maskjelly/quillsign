import type { EnvelopeStatus } from '@quillsign/core'
import { CircleCheck, CircleSlash, CircleX, Clock, Hourglass, PenLine, PencilLine, type LucideIcon } from 'lucide-react'
import { cx } from './cx'

export type StatusKey = 'draft' | 'action' | 'sent' | 'completed' | 'declined' | 'expired' | 'voided'

const BADGE: Record<StatusKey, { label: string; Icon: LucideIcon }> = {
  draft: { label: 'Draft', Icon: PencilLine },
  action: { label: 'Needs your signature', Icon: PenLine },
  sent: { label: 'Waiting for others', Icon: Clock },
  completed: { label: 'Completed', Icon: CircleCheck },
  declined: { label: 'Declined', Icon: CircleX },
  expired: { label: 'Expired', Icon: Hourglass },
  voided: { label: 'Voided', Icon: CircleSlash },
}

/** Badge key for an envelope (decision design:status-badges). */
export function statusKey(status: EnvelopeStatus, actionRequired = false): StatusKey {
  return status === 'sent' && actionRequired ? 'action' : status
}

export function statusLabel(status: EnvelopeStatus, actionRequired = false): string {
  return BADGE[statusKey(status, actionRequired)].label
}

export interface StatusBadgeProps {
  status: EnvelopeStatus
  /** sent AND the current user must act -> solid "Needs your signature". */
  actionRequired?: boolean
  size?: 'md' | 'sm'
  className?: string
}

/** Envelope status badge: 22px (sm 20) rounded rectangle, icon + label + colour, never colour alone (DESIGN.md §3.2). */
export function StatusBadge({ status, actionRequired, size = 'md', className }: StatusBadgeProps) {
  const key = statusKey(status, actionRequired)
  const { label, Icon } = BADGE[key]
  return (
    <span className={cx('qs-badge', `qs-badge--${size}`, `qs-status--${key}`, className)}>
      <Icon size={size === 'sm' ? 13 : 14} aria-hidden />
      {label}
    </span>
  )
}
