import { useEffect, useState, type ReactNode } from 'react'
import { FileSignature, Inbox, Menu as MenuIcon, Plus, Puzzle, Settings } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useEnvelopeCount } from '../features/dashboard/queries'
import { cx, IconButton, LinkButton, Modal, SearchField, Tooltip } from '../ui'
import { AccountMenu } from './AccountMenu'
import { getEeNav } from './ee'
import { Logo } from './Logo'
import { ROUTES } from './routes'
import { UsageCard } from './UsageCard'
import { useMediaQuery } from './useMediaQuery'

interface NavEntry {
  to: string
  label: string
  icon: ReactNode
  badge?: string
  end?: boolean
  /** Opens outside the app shell (Quick Sign). */
  external?: boolean
}

/**
 * Signed-in chrome (DESIGN.md §5.4 / §4.6): 52px topbar + 232px AppNav rail (≥1024), icon rail with
 * tooltips (760–1023), menu sheet from the topbar (<760, "New envelope" moves into the topbar).
 * Never shown on signer pages or Quick Sign. Owner: frontend-shell (#38).
 */
export function AppShell() {
  const action = useEnvelopeCount('action_required')
  const { pathname } = useLocation()
  const [sheetOpen, setSheetOpen] = useState(false)
  const compactRail = useMediaQuery('(min-width: 760px) and (max-width: 1023.98px)')

  useEffect(() => setSheetOpen(false), [pathname])

  const entries: NavEntry[] = [
    {
      to: ROUTES.dashboard,
      label: 'Envelopes',
      icon: <Inbox />,
      badge: action.count ? action.label : undefined,
    },
    { to: ROUTES.home, label: 'Quick Sign', icon: <FileSignature />, end: true, external: true },
    ...getEeNav('main').map((n) => ({ to: n.path, label: n.label, icon: <Puzzle /> })),
    { to: ROUTES.settings, label: 'Settings', icon: <Settings /> },
  ]

  return (
    <div className="qs-app">
      <a href="#main" className="qs-skip-link">
        Skip to content
      </a>
      <header className="qs-topbar">
        <IconButton label="Open menu" className="qs-topbar__menu" onClick={() => setSheetOpen(true)} tooltip={false}>
          <MenuIcon size={20} aria-hidden />
        </IconButton>
        <Link to={ROUTES.dashboard} className="qs-topbar__logo" aria-label="Quillsign, envelopes">
          <Logo />
        </Link>
        <div className="qs-topbar__search">{pathname !== ROUTES.dashboard && <GlobalSearch />}</div>
        <div className="qs-topbar__end">
          <LinkButton to={ROUTES.newEnvelope} variant="primary" size="sm" className="qs-topbar__new" leadingIcon={<Plus aria-hidden />}>
            New envelope
          </LinkButton>
          <AccountMenu />
        </div>
      </header>

      <div className="qs-app__body">
        <nav className="qs-appnav" aria-label="Main">
          <LinkButton to={ROUTES.newEnvelope} variant="primary" className="qs-appnav__new" leadingIcon={<Plus aria-hidden />} aria-label={compactRail ? 'New envelope' : undefined}>
            <span className="qs-appnav__label">New envelope</span>
          </LinkButton>
          <NavList entries={entries} compact={compactRail} />
          <div className="qs-appnav__spacer" />
          <div className="qs-appnav__usage">
            <UsageCard />
          </div>
        </nav>
        <main id="main" className="qs-app__main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      <Modal open={sheetOpen} onClose={() => setSheetOpen(false)} title="Menu" className="qs-nav-sheet">
        <nav aria-label="Main" className="qs-nav-sheet__nav">
          <NavList entries={entries} />
          <UsageCard />
        </nav>
      </Modal>
    </div>
  )
}

function NavList({ entries, compact }: { entries: NavEntry[]; compact?: boolean }) {
  return (
    <ul className="qs-navlist">
      {entries.map((e) => {
        const link = (
          <NavLink
            to={e.to}
            end={e.end}
            className={({ isActive }) => cx('qs-navlist__link', isActive && !e.external && 'is-active')}
            aria-label={compact ? (e.badge ? `${e.label}, ${e.badge} need your signature` : e.label) : undefined}
          >
            <span className="qs-navlist__icon" aria-hidden>
              {e.icon}
              {compact && e.badge && <span className="qs-navlist__dot" />}
            </span>
            <span className="qs-navlist__label">{e.label}</span>
            {e.badge && (
              <span className="qs-navlist__badge">
                {e.badge}
                <span className="qs-visually-hidden"> need your signature</span>
              </span>
            )}
          </NavLink>
        )
        return (
          <li key={e.to}>
            {compact ? (
              <Tooltip content={e.label} placement="right">
                {link}
              </Tooltip>
            ) : (
              link
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** ≥1024px: search envelopes from anywhere; Enter opens the dashboard filtered by the query. */
function GlobalSearch() {
  const navigate = useNavigate()
  const [value, setValue] = useState('')
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        const q = value.trim()
        navigate(q ? `${ROUTES.dashboard}?status=all&q=${encodeURIComponent(q)}` : ROUTES.dashboard)
        setValue('')
      }}
    >
      <SearchField value={value} onValueChange={setValue} label="Search envelopes" placeholder="Search envelopes" />
    </form>
  )
}
