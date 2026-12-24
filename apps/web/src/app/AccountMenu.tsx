import { Ellipsis, Keyboard, LogOut, UserRound } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useSession } from '../lib/session'
import { cx, Menu, RecipientAvatar } from '../ui'
import { settingsPath } from './routes'

/**
 * Account menu → Profile, Keyboard shortcuts, Sign out. `avatar` = 32px button (mobile topbar);
 * `row` = sidebar footer row with avatar, name, email and an ellipsis (design v3 D).
 */
export function AccountMenu({ onShowShortcuts, variant = 'avatar' }: { onShowShortcuts?: () => void; variant?: 'avatar' | 'row' }) {
  const { session, signOut } = useSession()
  const navigate = useNavigate()
  if (!session) return null
  const { user } = session
  return (
    <Menu
      label={`Account: ${user.name}`}
      className={cx('qs-account', variant === 'row' && 'qs-account--row')}
      align={variant === 'row' ? 'start' : undefined}
      unstyledTrigger
      triggerClassName="qs-account__trigger"
      trigger={
        variant === 'row' ? (
          <>
            <RecipientAvatar name={user.name} email={user.email} colorIndex={7} size={32} decorative />
            <span className="qs-account__text">
              <span className="qs-account__name">{user.name}</span>
              <span className="qs-account__email">{user.email}</span>
            </span>
            <Ellipsis className="qs-account__more" size={16} aria-hidden />
            <span className="qs-visually-hidden">Account: {user.name}</span>
          </>
        ) : (
          <>
            <RecipientAvatar name={user.name} email={user.email} colorIndex={7} size={32} decorative />
            <span className="qs-visually-hidden">Account: {user.name}</span>
          </>
        )
      }
      items={[
        { label: 'Profile', icon: <UserRound />, to: settingsPath('profile') },
        ...(onShowShortcuts ? [{ label: 'Keyboard shortcuts', icon: <Keyboard />, onSelect: onShowShortcuts }] : []),
        {
          label: 'Sign out',
          icon: <LogOut />,
          onSelect: () => {
            void signOut().finally(() => navigate('/login', { replace: true }))
          },
        },
      ]}
    />
  )
}
