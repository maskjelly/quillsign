import { ChevronDown, Menu as MenuIcon } from 'lucide-react'
import { Link, NavLink, Outlet } from 'react-router'
import { useSession } from '../lib/session'
import { LinkButton, Menu } from '../ui'
import { Logo } from './Logo'
import { ROUTES } from './routes'

/** Chrome for public pages (pricing, verify, legal). Quick Sign at / and the signer page have their own. */
export function PublicShell() {
  return (
    <div className="qs-public-shell">
      <PublicNav />
      <Outlet />
    </div>
  )
}

/**
 * Marketing nav (design v3 D): logo, quiet links (chevrons on the grouped ones), Log in, white bordered
 * "Send for signature", black "Sign a PDF now". Exported so other public pages can reuse it.
 */
export function PublicNav() {
  const { session } = useSession()
  return (
    <header className="topbar qs-site-header">
      <div className="qs-site-nav">
        <div className="qs-site-nav__left">
          <Link to={ROUTES.home} aria-label="Quillsign home" className="qs-site-nav__logo">
            <Logo size="lg" />
          </Link>
          <nav className="qs-shell-nav" aria-label="Site">
            <NavLink to={ROUTES.home} end>
              Product <ChevronDown aria-hidden />
            </NavLink>
            <NavLink to={ROUTES.verify}>Verify a PDF</NavLink>
            <NavLink to={ROUTES.pricing}>Pricing</NavLink>
          </nav>
        </div>
        <div className="qs-site-nav__right">
          {session ? (
            <Link to={ROUTES.dashboard} className="qs-site-nav__login">
              Go to dashboard
            </Link>
          ) : (
            <Link to={ROUTES.login} className="qs-site-nav__login">
              Log in
            </Link>
          )}
          <LinkButton to={session ? ROUTES.newEnvelope : ROUTES.signup} variant="secondary" className="qs-site-nav__send">
            Send for signature
          </LinkButton>
          <LinkButton to={ROUTES.home} variant="primary" className="qs-site-nav__sign">
            Sign a PDF now
          </LinkButton>
          <Menu
            label="Menu"
            className="qs-site-nav__burger"
            unstyledTrigger
            triggerClassName="qs-site-nav__burger-btn"
            trigger={<MenuIcon size={20} aria-hidden />}
            items={[
              { label: 'Product', to: ROUTES.home },
              { label: 'Verify a PDF', to: ROUTES.verify },
              { label: 'Pricing', to: ROUTES.pricing },
              session ? { label: 'Go to dashboard', to: ROUTES.dashboard } : { label: 'Log in', to: ROUTES.login },
              { label: 'Send for signature', to: session ? ROUTES.newEnvelope : ROUTES.signup },
            ]}
          />
        </div>
      </div>
    </header>
  )
}
