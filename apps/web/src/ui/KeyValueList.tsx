import type { ReactNode } from 'react'
import { cx } from './cx'

export interface KeyValueItem {
  label: ReactNode
  value: ReactNode
}

/** Label (muted, small) / value rows (DESIGN.md §4.3). */
export function KeyValueList({ items, className }: { items: KeyValueItem[]; className?: string }) {
  return (
    <dl className={cx('qs-kv', className)}>
      {items.map((item, i) => (
        <div key={i} className="qs-kv__row">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
