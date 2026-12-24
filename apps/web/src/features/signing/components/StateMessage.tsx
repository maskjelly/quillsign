import type { ReactNode } from 'react'

interface Props {
  icon: ReactNode
  tone?: 'muted' | 'success' | 'warning' | 'danger'
  title: ReactNode
  children?: ReactNode
  actions?: ReactNode
  /** Small print right under the actions (what the button gives you). */
  note?: ReactNode
  /** Quiet line under the actions, set off by a hairline. */
  footer?: ReactNode
  /** Done screens: 56px success circle + display-l title (DESIGN.md §5.8.7). Edge states: 48px icon well + display-s. */
  large?: boolean
}

/** The one message layout for done, declined and edge states (DESIGN.md §5.8.7–5.8.8), on a signer card. */
export function StateMessage({ icon, tone = 'muted', title, children, actions, note, footer, large }: Props) {
  return (
    <section className={`qs-sg-card qs-sg-state${large ? ' is-large' : ''}`}>
      <div className={`qs-sg-state-icon ${tone}`} aria-hidden>
        {icon}
      </div>
      <h1 className={large ? 'qs-sg-display-l' : 'qs-sg-display-s'}>{title}</h1>
      {children && <div className="qs-sg-state-body">{children}</div>}
      {actions && <div className="qs-sg-state-actions">{actions}</div>}
      {note && <p className="qs-sg-state-note">{note}</p>}
      {footer && <div className="qs-sg-state-footer">{footer}</div>}
    </section>
  )
}
