import { Keyboard, LogOut, UserRound } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useSession } from '../lib/session'
import { Menu, RecipientAvatar } from '../ui'
import { settingsPath } from './routes'

/** Topbar account menu (DESIGN.md §4.6): 32px avatar button → Profile, Keyboard shortcuts, Sign out. */
export function AccountMenu({ onShowShortcuts }: { onShowShortcuts?: () => void }) {
  const { session, signOut } = useSession()
  const navigate = useNavigate()
  if (!session) return null
  const { user } = session
  return (
    <Menu
      label={`Account: ${user.name}`}
      className="qs-account"
      unstyledTrigger
      triggerClassName="qs-account__trigger"
      trigger={
        <>
          <RecipientAvatar name={user.name} email={user.email} colorIndex={7} size={32} decorative />
          <span className="qs-visually-hidden">Account: {user.name}</span>
        </>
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
