import type { ReactNode } from 'react'
import { lowestPlanWith, PLANS } from '@quillsign/core/plans'
import { Lock, type LucideIcon } from 'lucide-react'
import { NavLink, useNavigate } from 'react-router'
import { getEeNav } from '../../app/ee'
import { settingsPath } from '../../app/routes'
import { cx, PlanBadge, Select } from '../../ui'
import { useSettingsContext } from './kit'
import { groupSections, visibleSections } from './registry'
import './settings.css'

interface NavItem {
  id: string
  label: string
  to: string
  icon?: LucideIcon
  badge?: string
}

/**
 * Settings frame (DESIGN.md §5.9 + §1.4): grouped 220px sub-nav (a Select below 760px) and the content
 * column. Sections come from the registry; legacy ee route modules with nav.section 'settings' are listed
 * under "More". Exported so those route modules can render inside the same frame.
 */
export function SettingsLayout({ active, children }: { active: string; children: ReactNode }) {
  const ctx = useSettingsContext()
  const navigate = useNavigate()
  const ent = ctx.entitlements
  const groups: { id: string; label: string; items: NavItem[] }[] = groupSections(visibleSections(ctx)).map((g) => ({
    id: g.id,
    label: g.label,
    items: g.sections.map((s) => {
      const locked = !!s.feature && !!ent && !ent.features[s.feature]
      const plan = s.feature ? (ctx.selfHosted ? 'Enterprise' : PLANS[lowestPlanWith(s.feature)].name) : undefined
      return { id: s.id, label: s.label, to: settingsPath(s.id), icon: s.icon, badge: locked ? plan : undefined }
    }),
  }))
  const registered = new Set(groups.flatMap((g) => g.items.map((i) => i.to)))
  const legacy = getEeNav('settings').filter((n) => !registered.has(n.path))
  if (legacy.length) groups.push({ id: 'more', label: 'More', items: legacy.map((n) => ({ id: n.path, label: n.label, to: n.path })) })
  const all = groups.flatMap((g) => g.items)
  const current = all.find((i) => i.id === active || i.to === active)

  return (
    <div className="qs-page qs-settings">
      <div className="qs-settings__grid">
        <nav className="qs-settings__nav" aria-label="Settings">
          <p className="qs-settings__nav-title">Settings</p>
          {groups.map((g) => (
            <div key={g.id} className="qs-settings__nav-group">
              <p className="qs-settings__nav-heading" id={`qs-set-nav-${g.id}`}>
                {g.label}
              </p>
              <ul className="qs-navlist" aria-labelledby={`qs-set-nav-${g.id}`}>
                {g.items.map((i) => (
                  <li key={i.id}>
                    <NavLink
                      to={i.to}
                      className={({ isActive }) => cx('qs-navlist__link', 'qs-settings__link', (isActive || i === current) && 'is-active')}
                      aria-current={i === current ? 'page' : undefined}
                    >
                      {i.icon && (
                        <span className="qs-navlist__icon">
                          <i.icon aria-hidden />
                        </span>
                      )}
                      <span className="qs-navlist__label">{i.label}</span>
                      {i.badge && (
                        <span className="qs-settings__lock" title={`Available on ${i.badge}`}>
                          <Lock aria-hidden />
                          <span className="qs-visually-hidden">Requires {i.badge}</span>
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="qs-settings__mobile-nav">
          <Select
            label="Settings section"
            hideLabel
            value={current?.to ?? settingsPath(active)}
            onChange={(e) => navigate(e.target.value)}
            options={all.map((i) => ({ value: i.to, label: i.badge ? `${i.label} (${i.badge})` : i.label }))}
          />
        </div>
        <div className="qs-settings__content">{children}</div>
      </div>
    </div>
  )
}

/** Page title + description of a section (h1). Rendered by SettingsPage from the section metadata. */
export function SectionHeader({ title, description, plan, actions }: { title: string; description: ReactNode; plan?: string; actions?: ReactNode }) {
  return (
    <header className="qs-settings__head">
      <div>
        <h1 className="qs-settings__title">
          {title} {plan && <PlanBadge plan={plan} />}
        </h1>
        <p className="qs-settings__lede">{description}</p>
      </div>
      {actions && <div className="qs-settings__head-actions">{actions}</div>}
    </header>
  )
}

/** Legacy: a group with its own heading. New sections use SettingsCard from kit.tsx. */
export function SettingsGroup({ title, description, children, className }: { title: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('qs-settings__group', className)}>
      <h2>{title}</h2>
      {description && <p className="qs-settings__group-desc">{description}</p>}
      {children}
    </section>
  )
}
