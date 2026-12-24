import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'subtle' | 'ghost' | 'danger' | 'danger-subtle' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonLookProps {
  variant?: ButtonVariant
  size?: ButtonSize
  leadingIcon?: ReactNode
  trailingIcon?: ReactNode
  /** Full width. */
  block?: boolean
}

export function buttonClass({ variant = 'secondary', size = 'md', block }: ButtonLookProps, className?: string) {
  return cx('qs-btn', `qs-btn--${variant}`, `qs-btn--${size}`, block && 'qs-btn--block', className)
}

export interface ButtonProps extends ButtonLookProps, ComponentProps<'button'> {
  /** Spinner replaces the leading icon, label stays, width unchanged, clicks ignored. */
  loading?: boolean
}

/** DESIGN.md §4.1. One primary per view region. */
export function Button({
  variant, size, block, leadingIcon, trailingIcon, loading = false, className, children, type = 'button',
  disabled, onClick, ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={buttonClass({ variant, size, block }, cx(loading && 'is-loading', className))}
      disabled={disabled}
      aria-busy={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
    >
      {loading ? <Spinner size={size === 'sm' ? 12 : 14} /> : leadingIcon}
      {children}
      {trailingIcon}
    </button>
  )
}
