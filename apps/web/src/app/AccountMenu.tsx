import { ChevronDown, LogOut, Settings } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useSession } from '../lib/session'
import { Menu, RecipientAvatar } from '../ui'
import { settingsPath } from './routes'

/** Topbar account menu: who you are, Settings, Sign out. */
export function AccountMenu() {
  const { session, signOut } = useSession()
  const navigate = useNavigate()
  if (!session) return null
  const { user } = session
  return (
    <Menu
      label={`Account: ${user.name}`}
      className="qs-account"
      trigger={
        <>
          <RecipientAvatar name={user.name} email={user.email} colorIndex={7} decorative />
          <span className="qs-account__name">{user.name}</span>
          <ChevronDown size={14} aria-hidden />
        </>
      }
      items={[
        { label: 'Settings', icon: <Settings />, to: settingsPath() },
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
