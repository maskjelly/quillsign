import { Link, Outlet } from 'react-router'
import { useSession } from '../lib/session'
import { Logo } from './Logo'

/** Chrome for public pages (pricing, auth, verify). Quick Sign at / and the signer page have their own. */
export function PublicShell() {
  const { session } = useSession()
  return (
    <div className="qs-public-shell">
      <header className="topbar">
        <Link to="/" aria-label="Quillsign home">
          <Logo />
        </Link>
        <nav className="qs-shell-nav">
          <Link to="/pricing">Pricing</Link>
          {session ? <Link to="/dashboard">Go to dashboard</Link> : <Link to="/login">Sign in</Link>}
        </nav>
      </header>
      <Outlet />
    </div>
  )
}
