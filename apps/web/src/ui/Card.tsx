import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'

export interface CardProps extends Omit<ComponentProps<'section'>, 'title'> {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Hover shadow; use when the whole card is clickable. */
  interactive?: boolean
  padding?: 'md' | 'lg' | 'none'
}

/** Surface, border, radius lg; flat at rest (DESIGN.md §4.3). */
export function Card({ title, description, actions, interactive, padding = 'md', className, children, ...rest }: CardProps) {
  return (
    <section {...rest} className={cx('qs-card', `qs-card--pad-${padding}`, interactive && 'is-interactive', className)}>
      {(title || actions) && (
        <header className="qs-card__head">
          <div>
            {title && <h3 className="qs-card__title">{title}</h3>}
            {description && <p className="qs-card__desc">{description}</p>}
          </div>
          {actions && <div className="qs-card__actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}
