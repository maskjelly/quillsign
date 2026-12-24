import type { ReactNode } from 'react'
import { cx } from './cx'

export interface EmptyStateProps {
  /** 44px line icon (e.g. <FileText size={44} />). */
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  secondary?: ReactNode
  className?: string
}

/** Centred, calm, specific copy; one primary action (DESIGN.md §4.4). */
export function EmptyState({ icon, title, description, action, secondary, className }: EmptyStateProps) {
  return (
    <div className={cx('qs-empty', className)}>
      {icon && <div className="qs-empty__icon" aria-hidden>{icon}</div>}
      <h2 className="qs-empty__title">{title}</h2>
      {description && <p className="qs-empty__desc">{description}</p>}
      {action && <div className="qs-empty__action">{action}</div>}
      {secondary && <div className="qs-empty__secondary">{secondary}</div>}
    </div>
  )
}
