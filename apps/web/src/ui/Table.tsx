import type { MouseEvent, ReactNode } from 'react'
import { cx } from './cx'
import { Skeleton } from './Skeleton'

export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  align?: 'start' | 'end'
  width?: string
  /**
   * Card layout below 760px: primary = full-width first line (title), secondary = inline next to it
   * (badge), meta = small line below, hidden = not shown on mobile. Default meta.
   */
  mobile?: 'primary' | 'secondary' | 'meta' | 'hidden'
  className?: string
}

export interface TableProps<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  /** Whole-row click (the title cell should still contain a real link for a11y). */
  onRowClick?: (row: T) => void
  loading?: boolean
  skeletonRows?: number
  /** Rendered instead of the body when there are no rows and not loading. */
  empty?: ReactNode
  /** Accessible table name. */
  caption: string
  className?: string
}

const INTERACTIVE = 'a,button,input,select,textarea,label,[role=menu],[role=menuitem],[data-row-ignore]'

/** DESIGN.md §4.3 Table: sunken header, 56px rows, row hover; cards below 760px. */
export function Table<T>({ columns, rows, rowKey, onRowClick, loading, skeletonRows = 6, empty, caption, className }: TableProps<T>) {
  const onClick = (row: T) => (e: MouseEvent<HTMLTableRowElement>) => {
    if (!onRowClick) return
    if ((e.target as Element).closest(INTERACTIVE)) return
    if (window.getSelection()?.toString()) return
    onRowClick(row)
  }

  if (!loading && rows.length === 0 && empty) return <div className={cx('qs-table-wrap', 'is-empty', className)}>{empty}</div>

  return (
    <div className={cx('qs-table-wrap', className)}>
      <table className="qs-table">
        <caption className="qs-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" style={{ width: c.width }} className={cx(c.align === 'end' && 'is-end', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody aria-busy={loading || undefined}>
          {loading
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={`sk-${i}`} className="is-skeleton">
                  {columns.map((c, j) => (
                    <td key={c.key} data-mobile={c.mobile ?? 'meta'}>
                      <Skeleton width={j === 0 ? '70%' : '50%'} />
                      {j === 0 && <Skeleton width="40%" height={10} className="qs-skeleton--sub" />}
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row) => (
                <tr key={rowKey(row)} onClick={onClick(row)} className={cx(onRowClick && 'is-clickable')}>
                  {columns.map((c) => (
                    <td key={c.key} data-mobile={c.mobile ?? 'meta'} className={cx(c.align === 'end' && 'is-end', c.className)}>
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  )
}
