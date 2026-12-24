import type { ReactNode } from 'react'
import { cx } from './cx'

export interface EmptyStateProps {
  /** Line icon, shown 24px in a 48px well (e.g. <FileText />). */
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Primary action (Button / LinkButton). */
  action?: ReactNode
  /** Quiet follow-up link: a plain <a> / <Link> / <button> is styled as a link (or pass a LinkButton). */
  secondary?: ReactNode
  className?: string
}

/** Centred, calm, specific copy; icon well, one primary action, optional link (DESIGN.md §4.4). */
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
