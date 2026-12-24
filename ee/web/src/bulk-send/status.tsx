import type { BulkSendRowStatus, BulkSendStatus, BulkSendSummary } from '@quillsign/core'
import { Ban, CircleCheck, CircleX, Clock, Loader, Pause, Send, type LucideIcon } from 'lucide-react'
import { cx } from './community'

// Batch and row badges reuse the kit's status badge look (qs-badge + qs-status--*), so they read like
// envelope badges: icon + label + colour, never colour alone (DESIGN.md §3.2).
type Look = 'draft' | 'sent' | 'completed' | 'declined' | 'expired' | 'voided'

const BATCH: Record<BulkSendStatus, { label: string; look: Look; Icon: LucideIcon }> = {
  queued: { label: 'Queued', look: 'draft', Icon: Clock },
  processing: { label: 'Sending', look: 'sent', Icon: Loader },
  paused: { label: 'Paused', look: 'expired', Icon: Pause },
  completed: { label: 'Completed', look: 'completed', Icon: CircleCheck },
  cancelled: { label: 'Cancelled', look: 'voided', Icon: Ban },
  failed: { label: 'Failed', look: 'declined', Icon: CircleX },
}

const ROW: Record<BulkSendRowStatus, { label: string; look: Look; Icon: LucideIcon }> = {
  pending: { label: 'Waiting', look: 'draft', Icon: Clock },
  processing: { label: 'Sending', look: 'sent', Icon: Loader },
  sent: { label: 'Sent', look: 'completed', Icon: Send },
  failed: { label: 'Failed', look: 'declined', Icon: CircleX },
  cancelled: { label: 'Cancelled', look: 'voided', Icon: Ban },
}

function Badge({ label, look, Icon, size }: { label: string; look: Look; Icon: LucideIcon; size: 'md' | 'sm' }) {
  return (
    <span className={cx('qs-badge', `qs-badge--${size}`, `qs-status--${look}`)}>
      <Icon size={12} strokeWidth={2} aria-hidden />
      {label}
    </span>
  )
}

export function BatchStatusBadge({ status, size = 'md' }: { status: BulkSendStatus; size?: 'md' | 'sm' }) {
  return <Badge {...BATCH[status]} size={size} />
}

export function RowStatusBadge({ status }: { status: BulkSendRowStatus }) {
  return <Badge {...ROW[status]} size="sm" />
}

/** Queued, sending or paused: the batch can still change (and be cancelled). */
export const isActive = (s: BulkSendStatus) => s === 'queued' || s === 'processing' || s === 'paused'
/** Still moving on its own: poll for progress. */
export const isRunning = (s: BulkSendStatus) => s === 'queued' || s === 'processing'

/** Rows that reached a final state. */
export const doneCount = (b: Pick<BulkSendSummary, 'progress'>) => b.progress.sent + b.progress.failed + b.progress.cancelled
