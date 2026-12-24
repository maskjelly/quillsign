import { Check, Copy } from 'lucide-react'
import { cx } from './cx'
import { useClipboard } from './useClipboard'

/** Middle-truncate: "a3f9c1…41c2". */
export function truncateMiddle(value: string, head = 6, tail = 4): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
}

export interface HashTextProps {
  value: string
  head?: number
  tail?: number
  /** Show the copy button (default true). */
  copy?: boolean
  /** Accessible description of what is copied, e.g. "document hash". */
  what?: string
  className?: string
}

/** Mono, middle-truncated, copy button; title holds the full value (DESIGN.md §4.3). */
export function HashText({ value, head = 6, tail = 4, copy = true, what = 'value', className }: HashTextProps) {
  const { copied, copy: write } = useClipboard()
  return (
    <span className={cx('qs-hash', className)}>
      <code title={value}>{truncateMiddle(value, head, tail)}</code>
      {copy && (
        <button
          type="button"
          className={cx('qs-hash__copy', copied && 'is-copied')}
          aria-label={copied ? 'Copied' : `Copy ${what}`}
          title={copied ? 'Copied' : `Copy ${what}`}
          onClick={() => void write(value)}
        >
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        </button>
      )}
      <span className="qs-visually-hidden" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </span>
  )
}
