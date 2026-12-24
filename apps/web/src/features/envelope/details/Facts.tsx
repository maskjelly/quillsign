import type { ReactNode } from 'react'
import { cx } from '../../../ui'

export interface Fact {
  label: ReactNode
  value: ReactNode
  /** Optional muted line under the value. */
  hint?: ReactNode
}

/**
 * Right-rail key/value list (DESIGN.md §1.4.6): label in muted 13px above a 14px value, aligned on one
 * edge so a narrow rail reads like a statement. Wide areas use the kit's KeyValueList instead.
 */
export function Facts({ items, className }: { items: (Fact | null | false | undefined)[]; className?: string }) {
  return (
    <dl className={cx('qsd-facts', className)}>
      {items.filter((f): f is Fact => !!f).map((f, i) => (
        <div key={i} className="qsd-fact">
          <dt>{f.label}</dt>
          <dd>
            {f.value}
            {f.hint && <span className="qsd-fact-hint">{f.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
