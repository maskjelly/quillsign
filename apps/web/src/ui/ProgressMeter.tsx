import type { RecipientRole, RecipientStatus } from '@quillsign/core'
import { cx } from './cx'

/** Signed / total over signers only (cc never sign). */
export function signerProgress(recipients: { role: RecipientRole; status: RecipientStatus }[]): { done: number; total: number } {
  const signers = recipients.filter((r) => r.role === 'signer')
  return { done: signers.filter((r) => r.status === 'signed').length, total: signers.length }
}

export interface ProgressMeterProps {
  done: number
  total: number
  /** Default "2 of 3 signed". */
  label?: string
  /** Hide the text, keep the bar (the label is still announced). */
  compact?: boolean
  className?: string
}

const MAX_SEGMENTS = 12

/** "2 of 3 signed" + thin segmented bar, one segment per signer (DESIGN.md §4.3). */
export function ProgressMeter({ done, total, label, compact, className }: ProgressMeterProps) {
  const text = label ?? `${done} of ${total} signed`
  const segmented = total > 0 && total <= MAX_SEGMENTS
  return (
    <span className={cx('qs-meter', compact && 'is-compact', className)}>
      {!compact && <span className="qs-meter__label">{text}</span>}
      <span
        className="qs-meter__bar"
        role="meter"
        aria-label={text}
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={done}
      >
        {segmented ? (
          Array.from({ length: total }, (_, i) => <span key={i} className={cx('qs-meter__seg', i < done && 'is-done')} />)
        ) : (
          <span className="qs-meter__seg is-done" style={{ flex: `0 0 ${total ? (done / total) * 100 : 0}%` }} />
        )}
      </span>
    </span>
  )
}
