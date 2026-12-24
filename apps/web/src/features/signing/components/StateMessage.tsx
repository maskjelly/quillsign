import type { ReactNode } from 'react'

interface Props {
  icon: ReactNode
  tone?: 'muted' | 'success' | 'warning'
  title: ReactNode
  children?: ReactNode
  actions?: ReactNode
  /** Quiet line under the actions. */
  footer?: ReactNode
  /** Done screens use the large display title (DESIGN.md §5.8.7); edge states use display-s. */
  large?: boolean
}

/** The one full-page message layout for done, declined and edge states (DESIGN.md §5.8.8). */
export function StateMessage({ icon, tone = 'muted', title, children, actions, footer, large }: Props) {
  return (
    <section className="qs-sg-state">
      <div className={`qs-sg-state-icon ${tone}`} aria-hidden>
        {icon}
      </div>
      <h1 className={large ? 'qs-sg-display-l' : 'qs-sg-display-s'}>{title}</h1>
      {children && <div className="qs-sg-state-body">{children}</div>}
      {actions && <div className="qs-sg-state-actions">{actions}</div>}
      {footer && <div className="qs-sg-state-body">{footer}</div>}
    </section>
  )
}
