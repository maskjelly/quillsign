import { cx } from './cx'
import { initialsOf, recipientColorVar } from './recipient'

export interface RecipientAvatarProps {
  name: string
  email?: string
  /** Stored colour slot 0..7 (decision design:recipient-colors). */
  colorIndex: number
  size?: 24 | 32
  /** Cycled colour (9th+ recipient): dashed ring keeps it distinguishable. */
  dashed?: boolean
  /** Hide from assistive tech when the name is already printed next to it. */
  decorative?: boolean
  className?: string
}

/** Initials in the recipient colour (DESIGN.md §4.3). */
export function RecipientAvatar({ name, email, colorIndex, size = 24, dashed, decorative, className }: RecipientAvatarProps) {
  const who = name || email || 'Recipient'
  return (
    <span
      className={cx('qs-avatar', `qs-avatar--${size}`, dashed && 'is-dashed', className)}
      style={{ background: recipientColorVar(colorIndex, 'fg') }}
      title={email && name ? `${name} <${email}>` : who}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : who}
      aria-hidden={decorative || undefined}
    >
      {initialsOf(name, email)}
    </span>
  )
}
