import { ArrowUpRight, Lock, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { cx, LinkButton, Tooltip } from '../../ui'
import { Logo } from '../Logo'
import { ROUTES } from '../routes'
import { UsageCard } from '../UsageCard'
import { isNavActive, lockedHint, type AppNavEntry, type AppNavGroup } from './useAppNav'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

/**
 * AppNav rail (DESIGN.md §4.6, §1.4): workspace switcher, grouped 32px items, Settings and the usage card
 * pinned to the bottom. "New envelope" lives in the page header (Envelopes), the topbar Create menu, N and
 * Cmd-K (decision shell:new-envelope). `compact` = 64px icon rail (760–1023px) with tooltips.
 */
export function AppNav({ groups, compact, account }: { groups: AppNavGroup[]; compact: boolean; account?: ReactNode }) {
  const footer = groups.find((g) => g.id === 'footer')
  return (
    <nav className={cx('qs-appnav', compact && 'is-compact')} aria-label="Main">
      <div className="qs-appnav__head">
        <Link to={ROUTES.dashboard} className="qs-appnav__logo" aria-label="Quillsign, envelopes">
          <Logo wordmark={!compact} tone="navy" />
        </Link>
        <WorkspaceSwitcher compact={compact} />
        <LinkButton
          to={ROUTES.newEnvelope}
          variant="primary"
          block
          className="qs-appnav__new"
          leadingIcon={<Plus aria-hidden />}
          aria-label={compact ? 'New envelope' : undefined}
        >
          {compact ? null : 'New envelope'}
        </LinkButton>
      </div>
      <div className="qs-appnav__scroll">
        {groups
          .filter((g) => g.id !== 'footer')
          .map((g) => (
            <NavGroup key={g.id} group={g} compact={compact} />
          ))}
      </div>
      <div className="qs-appnav__foot">
        {footer && <NavGroup group={footer} compact={compact} />}
        {!compact && <UsageCard />}
        {account && <div className="qs-appnav__account">{account}</div>}
      </div>
    </nav>
  )
}

export function NavGroup({ group, compact = false, onNavigate }: { group: AppNavGroup; compact?: boolean; onNavigate?: () => void }) {
  const { pathname } = useLocation()
  return (
    <div className="qs-navgroup">
      {group.label && !compact && <p className="qs-navgroup__label">{group.label}</p>}
      {group.label && compact && <hr className="qs-navgroup__rule" />}
      <ul className="qs-navlist">
        {group.entries.map((e) => (
          <li key={e.to}>
            <NavItem entry={e} active={isNavActive(e, pathname)} compact={compact} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Locked entry marker (decision design:locked-nav-badge): a quiet 14px lock, no plan text. The plan is named
 * by the row's tooltip (rail + side nav), the native title (inside dialogs, where portalled tooltips sit
 * under the top layer) and visually hidden text for screen readers.
 */
export function NavLock({ plan, native = false, className }: { plan: string; native?: boolean; className?: string }) {
  return (
    <span className={cx('qs-navlock', className)} title={native ? lockedHint(plan) : undefined}>
      <Lock aria-hidden />
      <span className="qs-visually-hidden">, {lockedHint(plan)}</span>
    </span>
  )
}

function NavItem({ entry: e, active, compact, onNavigate }: { entry: AppNavEntry; active: boolean; compact: boolean; onNavigate?: () => void }) {
  // onNavigate is only passed by the mobile menu sheet, a native <dialog>: there the lock carries a native title.
  const inSheet = onNavigate !== undefined
  const countText = e.count ? `, ${e.count} need your signature` : ''
  const lockText = e.plan ? `, ${lockedHint(e.plan)}` : ''
  const link = (
    <Link
      to={e.to}
      className={cx('qs-navlist__link', active && 'is-active', e.plan && 'is-locked')}
      aria-current={active ? 'page' : undefined}
      aria-label={compact ? `${e.label}${countText}${lockText}` : undefined}
      onClick={onNavigate}
    >
      <span className="qs-navlist__icon" aria-hidden>
        {e.icon}
        {compact && e.count && <span className="qs-navlist__dot" />}
        {compact && !e.count && e.plan && (
          <span className="qs-navlist__lockdot">
            <Lock />
          </span>
        )}
      </span>
      {!compact && (
        <>
          <span className="qs-navlist__label">{e.label}</span>
          {e.count && (
            <span className="qs-navlist__count">
              {e.count}
              <span className="qs-visually-hidden"> need your signature</span>
            </span>
          )}
          {e.plan && <NavLock plan={e.plan} native={inSheet} className="qs-navlist__lock" />}
          {e.external && <ArrowUpRight className="qs-navlist__ext" aria-hidden />}
        </>
      )}
    </Link>
  )
  if (compact) {
    return (
      <Tooltip content={e.plan ? `${e.label} · ${e.plan} plan` : e.label} placement="right">
        {link}
      </Tooltip>
    )
  }
  return e.plan && !inSheet ? (
    <Tooltip content={lockedHint(e.plan)} placement="right">
      {link}
    </Tooltip>
  ) : (
    link
  )
}
