import type { ReactNode } from 'react'
import { Breadcrumb, cx, type BreadcrumbItem } from '../ui'

export interface PageHeaderProps {
  title: ReactNode
  /** Object pages: trail back to the list, e.g. [{ label: 'Envelopes', to: '/dashboard' }, { label: title }]. */
  breadcrumb?: BreadcrumbItem[]
  /** Next to the title: status badge, plan badge, id with copy. */
  meta?: ReactNode
  /** One muted line under the title. */
  description?: ReactNode
  /** Right-aligned actions; at most one primary. */
  actions?: ReactNode
  className?: string
}

/**
 * Page header pattern (DESIGN.md §5.4, §1.4 #6): breadcrumb region → title (display-m) + meta, muted
 * description, actions right; 24px below. Stacks below 760px. Use it on every app page and object page.
 */
export function PageHeader({ title, breadcrumb, meta, description, actions, className }: PageHeaderProps) {
  return (
    <header className={cx('qs-pagehead', className)}>
      {breadcrumb && breadcrumb.length > 0 && <Breadcrumb items={breadcrumb} />}
      <div className="qs-pagehead__row">
        <div className="qs-pagehead__main">
          <div className="qs-pagehead__title-row">
            <h1 className="qs-page__title">{title}</h1>
            {meta && <div className="qs-pagehead__meta">{meta}</div>}
          </div>
          {description && <p className="qs-page__lede">{description}</p>}
        </div>
        {actions && <div className="qs-pagehead__actions">{actions}</div>}
      </div>
    </header>
  )
}
