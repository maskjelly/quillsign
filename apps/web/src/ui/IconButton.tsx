import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'
import { Tooltip } from './Tooltip'

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** Required accessible name; also shown as the tooltip. */
  label: string
  children: ReactNode
  /** sm = 28px (inside toasts, modals, notices), md = 32px (dense UI), lg = 44px (touch / signer mobile). */
  size?: 'sm' | 'md' | 'lg'
  tooltip?: boolean
  tooltipPlacement?: 'top' | 'bottom' | 'right'
}

/** Icon-only button (MVP .icon-btn), DESIGN.md §4.1. */
export function IconButton({ label, children, size = 'md', tooltip = true, tooltipPlacement, className, type = 'button', ...rest }: IconButtonProps) {
  const button = (
    <button {...rest} type={type} aria-label={label} className={cx('qs-icon-btn', `qs-icon-btn--${size}`, className)}>
      {children}
    </button>
  )
  return tooltip ? (
    <Tooltip content={label} placement={tooltipPlacement}>
      {button}
    </Tooltip>
  ) : (
    button
  )
}
