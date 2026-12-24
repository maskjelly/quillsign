import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { cx } from './cx'

export type NoticeTone = 'info' | 'success' | 'warning' | 'error'

const ICONS = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert }

export interface NoticeProps {
  tone?: NoticeTone
  title?: ReactNode
  children?: ReactNode
  /** Inline action (a Button / LinkButton, size sm). */
  action?: ReactNode
  onDismiss?: () => void
  className?: string
  /** Override the default icon (pass null for none). */
  icon?: ReactNode
}

/** Inline, persistent message (MVP .notice), DESIGN.md §4.4. Errors announce as alerts. */
export function Notice({ tone = 'info', title, children, action, onDismiss, className, icon }: NoticeProps) {
  const Icon = ICONS[tone]
  return (
    <div className={cx('qs-notice', `qs-notice--${tone}`, className)} role={tone === 'error' ? 'alert' : 'status'}>
      {icon === undefined ? <Icon size={18} aria-hidden className="qs-notice__icon" /> : icon}
      <div className="qs-notice__body">
        {title && <strong className="qs-notice__title">{title}</strong>}
        {children && <div className="qs-notice__text">{children}</div>}
      </div>
      {action && <div className="qs-notice__action">{action}</div>}
      {onDismiss && (
        <button type="button" className="qs-notice__dismiss" aria-label="Dismiss" onClick={onDismiss}>
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  )
}
