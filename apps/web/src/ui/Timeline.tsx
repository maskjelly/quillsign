import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cx } from './cx'
import { formatDateTime, formatDateTimeUtc } from './format'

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
}

/** Vertical audit timeline (DESIGN.md §4.3 / §5.11). */
export function Timeline({ items, label = 'Activity' }: { items: TimelineItem[]; label?: string }) {
  return (
    <ol className="qs-timeline" aria-label={label}>
      {items.map((item) => (
        <TimelineRow key={item.id} item={item} />
      ))}
    </ol>
  )
}

function TimelineRow({ item }: { item: TimelineItem }) {
  const [open, setOpen] = useState(false)
  return (
    <li className={cx('qs-timeline__item', `is-${item.tone ?? 'neutral'}`)}>
      <span className="qs-timeline__dot" aria-hidden>
        {item.icon}
      </span>
      <div className="qs-timeline__content">
        <div className="qs-timeline__line">
          <span className="qs-timeline__title">{item.title}</span>
          <time dateTime={item.time} title={formatDateTimeUtc(item.time)} className="qs-timeline__time">
            {formatDateTime(item.time)}
          </time>
        </div>
        {item.meta && <div className="qs-timeline__meta">{item.meta}</div>}
        {item.details && (
          <>
            <button type="button" className="qs-timeline__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? 'Hide details' : 'Details'}
              <ChevronDown size={14} aria-hidden className={cx(open && 'is-flipped')} />
            </button>
            {open && <div className="qs-timeline__details">{item.details}</div>}
          </>
        )}
      </div>
    </li>
  )
}
