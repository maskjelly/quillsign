import { Check, Copy } from 'lucide-react'
import { cx } from './cx'
import { truncateMiddle } from './HashText'
import { useClipboard } from './useClipboard'

export interface CopyableIdProps {
  value: string
  /** What the value is, for the button name: "Copy envelope ID". Default "ID". */
  label?: string
  /** Middle-truncate to head…tail characters (full value stays in the title and the clipboard). */
  head?: number
  tail?: number
  size?: 'sm' | 'md'
  className?: string
}

/** Object id in mono with a one-click copy button (DESIGN.md §1.4 "precision in the details"). */
export function CopyableId({ value, label = 'ID', head, tail, size = 'md', className }: CopyableIdProps) {
  const { copied, copy } = useClipboard()
  const shown = head !== undefined || tail !== undefined ? truncateMiddle(value, head ?? 8, tail ?? 4) : value
  return (
    <span className={cx('qs-copyid', `qs-copyid--${size}`, copied && 'is-copied', className)}>
      <code className="qs-copyid__value" title={value}>
        {shown}
      </code>
      <button
        type="button"
        className="qs-copyid__btn"
        aria-label={copied ? 'Copied' : `Copy ${label}`}
        title={copied ? 'Copied' : `Copy ${label}`}
        onClick={() => void copy(value)}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </button>
      <span className="qs-visually-hidden" aria-live="polite">
        {copied ? `${label} copied` : ''}
      </span>
    </span>
  )
}
