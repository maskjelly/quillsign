import type { ReactNode } from 'react'
import { cx } from './cx'

export interface KeyValueItem {
  label: ReactNode
  value: ReactNode
  /** Muted line under the value. */
  hint?: ReactNode
}

export interface KeyValueListProps {
  items: KeyValueItem[]
  /** columns = label left (160px) / value right; stacked = label above value (details rail). */
  layout?: 'columns' | 'stacked'
  className?: string
}

/** Label (muted, small) / value rows (DESIGN.md §4.3). */
export function KeyValueList({ items, layout = 'columns', className }: KeyValueListProps) {
  return (
    <dl className={cx('qs-kv', layout === 'stacked' && 'qs-kv--stacked', className)}>
      {items.map((item, i) => (
        <div key={i} className="qs-kv__row">
          <dt>{item.label}</dt>
          <dd>
            {item.value}
            {item.hint && <span className="qs-kv__hint">{item.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export interface DetailsListProps {
  items: KeyValueItem[]
  /** Rail heading, e.g. "Details". */
  title?: ReactNode
  actions?: ReactNode
  className?: string
}

/** Object-page right rail: "Details" heading + stacked label/value pairs (DESIGN.md §1.4 consistent object pages). */
export function DetailsList({ items, title, actions, className }: DetailsListProps) {
  return (
    <section className={cx('qs-details', className)}>
      {(title || actions) && (
        <header className="qs-details__head">
          {title && <h3 className="qs-details__title">{title}</h3>}
          {actions && <div className="qs-details__actions">{actions}</div>}
        </header>
      )}
      <KeyValueList items={items} layout="stacked" />
    </section>
  )
}
