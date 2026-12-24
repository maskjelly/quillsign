import { cx } from './cx'
import { RecipientAvatar } from './RecipientAvatar'

export interface AvatarPerson {
  id: string
  name: string
  email?: string
  /** null = "gets a copy" recipient (neutral avatar). */
  colorIndex: number | null
}

/** Stacked avatars: up to `max`, then "+N" (DESIGN.md §4.3). */
export function AvatarGroup({ people, max = 4, size = 24, className }: { people: AvatarPerson[]; max?: number; size?: 24 | 32; className?: string }) {
  const shown = people.slice(0, max)
  const rest = people.length - shown.length
  const names = people.map((p) => p.name || p.email).join(', ')
  return (
    <span className={cx('qs-avatar-group', className)} role="img" aria-label={names}>
      {shown.map((p) => (
        <RecipientAvatar key={p.id} name={p.name} email={p.email} colorIndex={p.colorIndex} size={size} decorative />
      ))}
      {rest > 0 && (
        <span className={cx('qs-avatar', `qs-avatar--${size}`, 'qs-avatar--more')} aria-hidden>
          +{rest}
        </span>
      )}
    </span>
  )
}
