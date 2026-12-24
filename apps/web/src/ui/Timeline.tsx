import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { CodeBlock } from './CodeBlock'
import { cx } from './cx'
import { formatDateTime, formatDateTimeUtc, formatRelative, formatTime } from './format'

export interface TimelineItem {
  id: string
  /** 16px line icon. */
  icon?: ReactNode
  tone?: 'neutral' | 'accent' | 'success' | 'danger' | 'warning'
  /** Plain-language sentence: "Dana Okafor signed". */
  title: ReactNode
  /** Actor / extra line. */
  meta?: ReactNode
  /** ISO timestamp; shown local, UTC in the tooltip. */
  time: string
  /** Expandable evidence (IP, user agent, event hash). */
  details?: ReactNode
  /** Raw event (object = pretty JSON), shown in a mono CodeBlock when expanded. */
  raw?: string | object
}

export interface TimelineProps {
  items: TimelineItem[]
  label?: string
  /** "2 hours ago" instead of the local date-time; the exact UTC time stays in the tooltip. */
  relativeTime?: boolean
  /**
   * Time-only stamps ("14:05") for rows already grouped under a day heading. The exact UTC
   * time stays in the tooltip and, for raw-only rows, at the top of the expanded panel.
   */
  timeOnly?: boolean
}

type Stamp = 'datetime' | 'time' | 'relative'

function stampText(iso: string, stamp: Stamp): string {
  if (stamp === 'time') return formatTime(iso)
  if (stamp === 'relative') return formatRelative(iso)
  return formatDateTime(iso)
}

/** Vertical audit timeline (DESIGN.md §4.3 / §5.11). */
export function Timeline({ items, label = 'Activity', relativeTime, timeOnly }: TimelineProps) {
  const stamp: Stamp = timeOnly ? 'time' : relativeTime ? 'relative' : 'datetime'
  return (
    <ol className={cx('qs-timeline', timeOnly && 'is-time-only')} aria-label={label}>
      {items.map((item) => (
        <TimelineRow key={item.id} item={item} stamp={stamp} />
      ))}
    </ol>
  )
}

function TimelineRow({ item, stamp }: { item: TimelineItem; stamp: Stamp }) {
  const [open, setOpen] = useState(false)
  const expandable = item.details !== undefined || item.raw !== undefined
  return (
    <li className={cx('qs-timeline__item', `is-${item.tone ?? 'neutral'}`)}>
      <span className="qs-timeline__dot" aria-hidden>
        {item.icon}
      </span>
      <div className="qs-timeline__content">
        <div className="qs-timeline__line">
          <span className="qs-timeline__title">{item.title}</span>
          <time dateTime={item.time} title={formatDateTimeUtc(item.time)} className="qs-timeline__time">
            {stampText(item.time, stamp)}
          </time>
        </div>
        {item.meta && <div className="qs-timeline__meta">{item.meta}</div>}
        {expandable && (
          <>
            <button type="button" className="qs-timeline__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? 'Hide details' : 'Details'}
              <ChevronDown size={14} aria-hidden className={cx(open && 'is-flipped')} />
            </button>
            {open && (
              <div className="qs-timeline__details">
                {/* Consumers that pass `details` own the evidence layout (and its UTC row). */}
                {item.details === undefined && (
                  <p className="qs-timeline__exact">
                    <span>Time (UTC)</span> <time dateTime={item.time}>{formatDateTimeUtc(item.time)}</time>
                  </p>
                )}
                {item.details}
                {item.raw !== undefined && (
                  <CodeBlock
                    className="qs-timeline__raw"
                    title="Raw event"
                    language={typeof item.raw === 'string' ? 'text' : 'json'}
                    code={typeof item.raw === 'string' ? item.raw : JSON.stringify(item.raw, null, 2)}
                    maxHeight={280}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </li>
  )
}
