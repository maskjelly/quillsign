import { Link, NavLink, Outlet } from 'react-router'
import { useSession } from '../lib/session'
import { Logo } from './Logo'

/** Signed-in chrome (DESIGN.md §5.4). Owner: frontend-shell (#38). */
export function AppShell() {
  const { session, signOut } = useSession()
  return (
    <div className="qs-app-shell">
      <header className="topbar">
        <Link to="/dashboard" aria-label="Envelopes">
          <Logo />
        </Link>
        <nav className="qs-shell-nav">
          <NavLink to="/dashboard">Envelopes</NavLink>
          <NavLink to="/settings">Settings</NavLink>
        </nav>
        <span className="qs-shell-user">{session?.user.name}</span>
        <button className="btn ghost" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <Outlet />
    </div>
  )
}
