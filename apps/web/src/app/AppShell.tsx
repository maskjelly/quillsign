import { useCallback, useEffect, useState } from 'react'
import { FileSignature, LayoutTemplate, Menu as MenuIcon, Plus, Search } from 'lucide-react'
import { Link, Outlet, useLocation, useMatches } from 'react-router'
import { IconButton, Kbd, LinkButton, Menu, Modal, ShortcutSheet } from '../ui'
import { AccountMenu } from './AccountMenu'
import { Logo } from './Logo'
import { ROUTES, type ShellRouteHandle } from './routes'
import { AppNav, NavGroup } from './shell/AppNav'
import { CommandMenu } from './shell/CommandMenu'
import { MOD_KEY, SHELL_SHORTCUTS } from './shell/shortcuts'
import { useAppNav } from './shell/useAppNav'
import { useShellShortcuts } from './shell/useShellShortcuts'
import { WorkspaceSwitcher } from './shell/WorkspaceSwitcher'
import { UsageCard } from './UsageCard'
import { useMediaQuery } from './useMediaQuery'

/**
 * Signed-in chrome (DESIGN.md §5.4, §4.6, §1.4). Owner: frontend-shell.
 * - ≥1024 (design v3 D): full-height white AppNav (logo, workspace, black New envelope, nav, usage, account row)
 *   beside a 56px topbar over the content (search / command menu, Create menu).
 * - 760–1023: 64px icon rail with tooltips.
 * - <760: no rail; menu sheet from the topbar, "New envelope" in the topbar.
 * Routes whose handle is `{ chrome: 'focus' }` (the composer) render full-bleed with no topbar/AppNav (#107).
 */
export function AppShell() {
  const focus = useMatches().some((m) => (m.handle as ShellRouteHandle | undefined)?.chrome === 'focus')
  return focus ? <FocusLayout /> : <AppChrome />
}

/** Full-screen workspace inside the signed-in area: the page brings its own bar. */
function FocusLayout() {
  return (
    <div className="qs-app qs-app--focus">
      <a href="#main" className="qs-skip-link">
        Skip to content
      </a>
      <main id="main" className="qs-app__focus" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  )
}

function AppChrome() {
  const { pathname } = useLocation()
  const nav = useAppNav()
  const compactRail = useMediaQuery('(min-width: 760px) and (max-width: 1023.98px)')
  const noRail = useMediaQuery('(max-width: 759.98px)')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [commandsOpen, setCommandsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  useEffect(() => setSheetOpen(false), [pathname])

  const openCommands = useCallback(() => {
    setShortcutsOpen(false)
    setCommandsOpen(true)
  }, [])
  const closeCommands = useCallback(() => setCommandsOpen(false), [])
  const openShortcuts = useCallback(() => setShortcutsOpen(true), [])

  useShellShortcuts(true, { commands: openCommands, search: openCommands, shortcuts: openShortcuts })

  return (
    <div className="qs-app">
      <a href="#main" className="qs-skip-link">
        Skip to content
      </a>
      <div className="qs-app__body">
        <AppNav groups={nav} compact={compactRail} account={noRail ? undefined : <AccountMenu variant="row" onShowShortcuts={openShortcuts} />} />
        <div className="qs-app__col">
          <header className="qs-topbar">
            <div className="qs-topbar__start">
              <IconButton label="Open menu" className="qs-topbar__menu" onClick={() => setSheetOpen(true)} tooltip={false}>
                <MenuIcon size={20} aria-hidden />
              </IconButton>
              <Link to={ROUTES.dashboard} className="qs-topbar__logo" aria-label="Quillsign, envelopes">
                <Logo />
              </Link>
            </div>
            <div className="qs-topbar__end">
              <button type="button" className="qs-topbar__search" onClick={openCommands} aria-keyshortcuts="Meta+K Control+K /">
                <Search size={16} aria-hidden />
                <span className="qs-topbar__search-text">Search</span>
                <span className="qs-topbar__search-keys" aria-hidden>
                  <Kbd>{MOD_KEY}K</Kbd>
                </span>
              </button>
              <IconButton label="Search" className="qs-topbar__search-icon" onClick={openCommands} tooltip={false}>
                <Search size={18} aria-hidden />
              </IconButton>
              <LinkButton
                to={ROUTES.newEnvelope}
                variant="primary"
                size="sm"
                className="qs-topbar__new"
                leadingIcon={<Plus aria-hidden />}
                aria-label="New envelope"
              >
                New
              </LinkButton>
              <Menu
                label="Create"
                className="qs-topbar__create"
                unstyledTrigger
                triggerClassName="qs-topbar__create-btn"
                trigger={
                  <>
                    <Plus size={18} aria-hidden />
                    <span className="qs-visually-hidden">Create</span>
                  </>
                }
                items={[
                  { label: 'New envelope', icon: <Plus />, to: ROUTES.newEnvelope },
                  { label: 'From a template', icon: <LayoutTemplate />, to: ROUTES.templates },
                  { label: 'Sign a PDF yourself', icon: <FileSignature />, to: ROUTES.home },
                ]}
              />
              {noRail && <AccountMenu onShowShortcuts={openShortcuts} />}
            </div>
          </header>
          <main id="main" className="qs-app__main" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>

      <Modal open={sheetOpen} onClose={() => setSheetOpen(false)} title="Menu" className="qs-nav-sheet">
        <nav aria-label="Main" className="qs-nav-sheet__nav">
          <WorkspaceSwitcher compact={false} />
          {nav.map((g) => (
            <NavGroup key={g.id} group={g} onNavigate={() => setSheetOpen(false)} />
          ))}
          <UsageCard />
        </nav>
      </Modal>

      {commandsOpen && <CommandMenu nav={nav} onClose={closeCommands} onShowShortcuts={openShortcuts} />}
      <ShortcutSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} groups={SHELL_SHORTCUTS} />
    </div>
  )
}
